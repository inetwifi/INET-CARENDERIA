import express from "express";
import pg from "pg";
import crypto from "node:crypto";
import { promisify } from "node:util";

const { Pool } = pg;
const scrypt = promisify(crypto.scrypt);
const app = express();
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: true } });
const PORT = Number(process.env.PORT || 3000);
const COOKIE = "inet_care_session";
const SESSION_HOURS = 8;
const PREAUTH_MINUTES = 5;
const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

app.disable("x-powered-by");
app.use(express.json({ limit: "16kb" }));

const allowedOrigins = (process.env.APP_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
app.use((req, res, next) => {
  const origin = req.get("origin");
  if (origin && !allowedOrigins.includes(origin)) return res.status(403).json({ error: "Origin not allowed" });
  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

const digest = value => crypto.createHash("sha256").update(value).digest("hex");
const newToken = () => crypto.randomBytes(32).toString("base64url");
const cookieOptions = { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/" };
function setCookie(res, token, maxAgeSeconds) {
  res.cookie(COOKIE, token, { ...cookieOptions, maxAge: maxAgeSeconds * 1000 });
}
function clearCookie(res) { res.clearCookie(COOKIE, cookieOptions); }

async function hashSecret(secret) {
  const salt = crypto.randomBytes(16);
  const derived = await scrypt(secret, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt:${salt.toString("hex")}:${Buffer.from(derived).toString("hex")}`;
}
async function verifySecret(secret, encoded) {
  if (!encoded || !encoded.startsWith("scrypt:")) return false;
  const [, saltHex, hashHex] = encoded.split(":");
  const expected = Buffer.from(hashHex || "", "hex");
  if (!saltHex || expected.length !== 64) return false;
  const actual = Buffer.from(await scrypt(secret, Buffer.from(saltHex, "hex"), 64, { N: 16384, r: 8, p: 1 }));
  return crypto.timingSafeEqual(actual, expected);
}
async function createSession(userId, stage) {
  const token = newToken();
  const minutes = stage === "pin_pending" ? PREAUTH_MINUTES : SESSION_HOURS * 60;
  await pool.query(
    "insert into auth_sessions(user_id,token_hash,stage,expires_at) values($1,$2,$3,now()+($4 * interval '1 minute'))",
    [userId, digest(token), stage, minutes]
  );
  return { token, minutes };
}
async function currentSession(req, requiredStage = "authenticated") {
  const token = req.cookies?.[COOKIE];
  if (!token) return null;
  const { rows } = await pool.query(
    `select s.id as session_id,s.user_id,s.stage,s.expires_at,u.username,u.display_name,u.role,u.active
       from auth_sessions s join app_users u on u.id=s.user_id
      where s.token_hash=$1 and s.expires_at>now()`,
    [digest(token)]
  );
  const session = rows[0];
  if (!session || !session.active) return null;
  if (requiredStage === "authenticated" && session.stage !== "authenticated") return null;
  return session;
}
app.use((req, _res, next) => {
  // cookie-parser is intentionally not required; read only our named cookie.
  const raw = req.headers.cookie || "";
  const pair = raw.split(";").map(v => v.trim()).find(v => v.startsWith(COOKIE + "="));
  req.cookies = pair ? { [COOKIE]: decodeURIComponent(pair.slice(COOKIE.length + 1)) } : {};
  next();
});

app.get("/api/health", (_req, res) => res.json({ ok: true, service: "inet-carenderia-auth" }));

app.post("/api/auth/login", async (req, res) => {
  const username = String(req.body?.username || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  if (!username || !password || username.length > 80 || password.length > 200)
    return res.status(400).json({ error: "Enter username and password." });
  const { rows } = await pool.query(
    "select id,username,display_name,role,active,password_hash,failed_login_attempts,locked_until from app_users where lower(username)=$1 limit 1",
    [username]
  );
  const user = rows[0];
  if (!user || !user.active || (user.locked_until && new Date(user.locked_until) > new Date()) ||
      !(await verifySecret(password, user.password_hash))) {
    if (user) {
      const attempts = Number(user.failed_login_attempts || 0) + 1;
      await pool.query(
        `update app_users set failed_login_attempts=$2,
          locked_until=case when $2 >= $3 then now()+($4 * interval '1 minute') else locked_until end
          where id=$1`,
        [user.id, attempts, MAX_ATTEMPTS, LOCK_MINUTES]
      );
      await pool.query("insert into security_audit_logs(user_id,event) values($1,'login_failed')", [user.id]);
    }
    return res.status(401).json({ error: "Invalid username or password." });
  }
  await pool.query("update app_users set failed_login_attempts=0,locked_until=null,last_login_at=now() where id=$1", [user.id]);
  const requiresPin = user.role === "owner" || user.role === "admin";
  const session = await createSession(user.id, requiresPin ? "pin_pending" : "authenticated");
  setCookie(res, session.token, session.minutes * 60);
  await pool.query("insert into security_audit_logs(user_id,event) values($1,$2)", [user.id, requiresPin ? "password_accepted_pin_required" : "staff_login"]);
  res.json({ ok: true, next: requiresPin ? "pin" : "dashboard", displayName: user.display_name, role: user.role });
});

app.post("/api/auth/pin", async (req, res) => {
  const session = await currentSession(req, "pin_pending");
  if (!session || !["owner", "admin"].includes(session.role)) {
    clearCookie(res); return res.status(401).json({ error: "Please sign in again." });
  }
  const pin = String(req.body?.pin || "");
  const { rows } = await pool.query("select pin_hash from app_users where id=$1 and active=true", [session.user_id]);
  const valid = /^\d{6}$/.test(pin) && await verifySecret(pin, rows[0]?.pin_hash);
  if (!valid) {
    await pool.query("delete from auth_sessions where id=$1", [session.session_id]);
    await pool.query("insert into security_audit_logs(user_id,event) values($1,'pin_failed_session_revoked')", [session.user_id]);
    clearCookie(res);
    return res.status(401).json({ error: "Incorrect PIN. Sign in again." });
  }
  await pool.query("update auth_sessions set stage='authenticated',expires_at=now()+($2 * interval '1 hour'),last_seen_at=now() where id=$1",
    [session.session_id, SESSION_HOURS]);
  await pool.query("insert into security_audit_logs(user_id,event) values($1,'pin_accepted')", [session.user_id]);
  setCookie(res, req.cookies[COOKIE], SESSION_HOURS * 3600);
  res.json({ ok: true, next: "admin_dashboard" });
});

app.post("/api/auth/logout", async (req, res) => {
  const token = req.cookies?.[COOKIE];
  if (token) await pool.query("delete from auth_sessions where token_hash=$1", [digest(token)]);
  clearCookie(res);
  res.json({ ok: true });
});

app.get("/api/auth/me", async (req, res) => {
  const session = await currentSession(req);
  if (!session) return res.status(401).json({ authenticated: false });
  res.json({ authenticated: true, username: session.username, displayName: session.display_name, role: session.role });
});

app.use((err, _req, res, _next) => {
  console.error("Request failed", err?.message || "unknown");
  res.status(500).json({ error: "Server error." });
});

app.listen(PORT, () => console.log(`INET CARENDERIA auth API listening on ${PORT}`));
