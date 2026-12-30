import express from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import pg from "pg";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { createAuthClient } from "@neon/auth";
import { createStaffAuthRouter } from "./staff-auth-router.mjs";
import { createBusinessRouter } from "./business-router.mjs";
import { createAdminPinRouter, verifyAdminPinSession } from "./admin-pin-router.mjs";
import { createAdminPinRecoveryRouter } from "./admin-pin-recovery-router.mjs";

const { Pool } = pg;
const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
app.use(express.json({ limit: "256kb", strict: true }));

// Keep compatibility with the existing Render ALLOWED_ORIGIN setting while
// allowing the candidate environment to use CORS_ORIGINS for multiple origins.
const configuredOrigins = process.env.CORS_ORIGINS || process.env.ALLOWED_ORIGIN || "https://inetwifi.github.io";
const allowedOrigins = new Set(
  String(configuredOrigins).split(",").map(v => v.trim()).filter(Boolean)
);
app.use((req, res, next) => {
  const origin = req.get("origin");
  if (origin && !allowedOrigins.has(origin)) return res.status(403).json({ error: "Origin not allowed." });
  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Credentials", "false");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Authorization,Content-Type,Idempotency-Key,X-Admin-PIN-Session");
  if (req.method === "OPTIONS") return res.status(204).end();
  next();
});
app.use("/", rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: "draft-7", legacyHeaders: false }));
// Public checkout has a tighter per-IP ceiling than the general API.
app.use("/public/orders", rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false }));

const databaseUrl = process.env.DATABASE_URL;
const authBaseUrl = process.env.NEON_AUTH_BASE_URL;
const recoveryAuthClient = authBaseUrl ? createAuthClient(authBaseUrl, { fetchOptions: { headers: { Origin: process.env.NEON_AUTH_ORIGIN || "https://inetwifi.github.io" } } }) : null;
const jwksUrl = process.env.NEON_AUTH_JWKS_URL;
const configuredPoolMax = Number.parseInt(process.env.PG_POOL_MAX || "10", 10);
const poolMax = Number.isInteger(configuredPoolMax) && configuredPoolMax >= 1 && configuredPoolMax <= 50
  ? configuredPoolMax
  : 10;
const pool = databaseUrl ? new Pool({
  connectionString: databaseUrl,
  max: poolMax,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
  ssl: process.env.PGSSLMODE === "disable" ? false : { rejectUnauthorized: true }
}) : null;
let jwks;
const getJwks = () => {
  if (!jwksUrl) throw new Error("Authentication verifier is not configured.");
  jwks ||= createRemoteJWKSet(new URL(jwksUrl));
  return jwks;
};

async function authenticate(req, res, next) {
  try {
    if (!pool || !authBaseUrl || !jwksUrl) return res.status(503).json({ error: "Authentication service is not configured." });
    const header = req.get("authorization") || "";
    if (!header.toLowerCase().startsWith("bearer ")) return res.status(401).json({ error: "Login required." });
    const issuer = process.env.NEON_AUTH_ISSUER || new URL(authBaseUrl).origin;
    const { payload } = await jwtVerify(header.slice(7), getJwks(), { issuer });
    if (typeof payload.sub !== "string") return res.status(401).json({ error: "Invalid session." });
    const q = await pool.query(
      `select a.id::text,a.email,a.display_name,a.role,a.active,
              u."emailVerified" as email_verified
         from public.app_users a
         join neon_auth."user" u on u.id::text=a.auth_subject
        where a.auth_subject=$1
        limit 1`,
      [payload.sub]
    );
    const user = q.rows[0];
    if (!user || !user.active || !user.email_verified) return res.status(403).json({ error: "Account is not active or verified." });
    req.auth = { userId: user.id, email: user.email, displayName: user.display_name, role: String(user.role).toLowerCase() };
    next();
  } catch {
    return res.status(401).json({ error: "Session could not be verified." });
  }
}
const requireAdmin = (req, res, next) => authenticate(req, res, async () => {
  if (!["owner", "admin"].includes(req.auth.role)) return res.status(403).json({ error: "Owner/Admin access required." });
  try {
    const pinSession = req.get("x-admin-pin-session") || "";
    if (!(await verifyAdminPinSession(pool, req.auth.userId, pinSession))) return res.status(403).json({ error: "Verified Admin PIN session required." });
    next();
  } catch (error) { next(error); }
});
const requireOwner = (req, res, next) => authenticate(req, res, async () => {
  if (req.auth.role !== "owner") return res.status(403).json({ error: "Owner access required." });
  try {
    const pinSession = req.get("x-admin-pin-session") || "";
    if (!(await verifyAdminPinSession(pool, req.auth.userId, pinSession))) return res.status(403).json({ error: "Verified Owner PIN session required." });
    next();
  } catch (error) { next(error); }
});

app.get("/health", async (_req, res) => {
  let database = "not_configured";
  if (pool) {
    try { await pool.query("select 1"); database = "connected"; }
    catch { database = "unavailable"; }
  }
  const authentication = authBaseUrl && jwksUrl ? "configured" : "not_configured";
  const ready = database === "connected" && authentication === "configured";
  res.status(ready ? 200 : 503).json({
    service: "INET CARENDERIA API",
    status: ready ? "ok" : "degraded",
    database,
    authentication
  });
});
app.get("/auth/me", authenticate, (req, res) => {
  res.json({ authenticated: true, user: { id: req.auth.userId, email: req.auth.email, name: req.auth.displayName, role: req.auth.role } });
});
app.use("/", (req, res, next) => {
  if (!pool) return res.status(503).json({ error: "Database connection is not configured." });
  next();
});

const OWNER_EMAIL = "inetwifisantillan@gmail.com";
const ownerBootstrapLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 8, standardHeaders: "draft-7", legacyHeaders: false });
app.post("/auth/bootstrap-owner", ownerBootstrapLimit, async (req, res, next) => {
  try {
    if (!authBaseUrl || !jwksUrl) return res.status(503).json({ error: "Authentication service is not configured." });
    const header = req.get("authorization") || "";
    if (!header.toLowerCase().startsWith("bearer ")) return res.status(401).json({ error: "Sign in after verifying the Owner email." });
    const issuer = process.env.NEON_AUTH_ISSUER || new URL(authBaseUrl).origin;
    const { payload } = await jwtVerify(header.slice(7), getJwks(), { issuer });
    if (typeof payload.sub !== "string") return res.status(401).json({ error: "Invalid session." });
    const verified = await pool.query(
      'select id::text,email,name,"emailVerified" as verified from neon_auth."user" where id::text=$1 limit 1',
      [payload.sub]
    );
    const identity = verified.rows[0];
    if (!identity || identity.verified !== true || String(identity.email || "").toLowerCase() !== OWNER_EMAIL) {
      return res.status(403).json({ error: "Only the verified Owner email can initialize this account." });
    }
    const displayName = String(req.body?.displayName || identity.name || "INET CARENDERIA Owner").trim().slice(0, 120) || "INET CARENDERIA Owner";
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query("select pg_advisory_xact_lock(hashtext('inet-carenderia-owner-bootstrap'))");
      const existing = await client.query("select id::text,auth_subject from public.app_users where role='owner' limit 1");
      if (existing.rowCount && existing.rows[0].auth_subject !== payload.sub) {
        await client.query("rollback");
        return res.status(409).json({ error: "An Owner account is already initialized." });
      }
      let owner;
      if (existing.rowCount) {
        const updated = await client.query(
          "update public.app_users set email=$2,display_name=$3,active=true,updated_at=now() where id=$1 returning id::text,email,display_name,role",
          [existing.rows[0].id, identity.email, displayName]
        );
        owner = updated.rows[0];
      } else {
        const created = await client.query(
          "insert into public.app_users(email,display_name,role,active,auth_subject) values($1,$2,'owner',true,$3) returning id::text,email,display_name,role",
          [identity.email, displayName, payload.sub]
        );
        owner = created.rows[0];
      }
      await client.query("commit");
      return res.json({ ok: true, user: { id: owner.id, email: owner.email, name: owner.display_name, role: owner.role } });
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally { client.release(); }
  } catch (error) { next(error); }
});
app.use("/", createAdminPinRecoveryRouter({
  pool,
  ownerEmail: OWNER_EMAIL,
  pepper: process.env.PIN_RECOVERY_PEPPER,
  verifyOtp: async (email, otp) => {
    if (!recoveryAuthClient) throw new Error("Neon Auth recovery client is not configured.");
    const result = await recoveryAuthClient.emailOtp.checkVerificationOtp({
      email, otp, type: "forget-password"
    });
    if (result?.error) throw result.error;
    return Boolean(result?.data?.success);
  }
}));

app.use("/", createAdminPinRouter({ pool, authenticate }));
app.use("/", createStaffAuthRouter({ pool, requireAdmin }));
app.use("/", createBusinessRouter({ pool, authenticate, requireAdmin, requireOwner }));
app.get("/owner/check", requireOwner, (_req, res) => res.json({ ok: true, role: "owner" }));

app.use((err, _req, res, _next) => {
  // SQL details and secrets must never be returned to clients.
  console.error("INET CARENDERIA API request failed:", err?.code || err?.name || "unknown");
  res.status(500).json({ error: "The request could not be completed. Please try again." });
});
const port = Number(process.env.PORT || 3000);
app.listen(port, "0.0.0.0", () => console.log("INET CARENDERIA API listening on", port));
