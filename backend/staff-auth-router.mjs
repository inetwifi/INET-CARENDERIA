import express from "express";
import crypto from "node:crypto";
import { promisify } from "node:util";
import rateLimit from "express-rate-limit";

const scrypt = promisify(crypto.scrypt);
const norm = v => String(v || "").trim().normalize("NFKC").replace(/\s+/g, " ").toLowerCase();
const token = () => crypto.randomBytes(32).toString("base64url");
const digest = v => crypto.createHash("sha256").update(v).digest("hex");
const bearer = req => (req.get("authorization") || "").replace(/^Bearer /, "");
const validPin = v => /^\d{6}$/.test(String(v || ""));

async function hash(v) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(v, salt, 64);
  return "scrypt:" + salt.toString("hex") + ":" + Buffer.from(key).toString("hex");
}
async function verify(v, encoded) {
  if (!encoded || !encoded.startsWith("scrypt:")) return false;
  const [, salt, expectedHex] = encoded.split(":");
  const expected = Buffer.from(expectedHex || "", "hex");
  if (!salt || !expected.length) return false;
  const actual = Buffer.from(await scrypt(v, Buffer.from(salt, "hex"), expected.length));
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export function createStaffAuthRouter({ pool, requireAdmin, sessionHours = 12 }) {
  if (!pool || typeof requireAdmin !== "function") throw new Error("Trusted pool and requireAdmin middleware required");
  const r = express.Router();
  const loginLimit = rateLimit({ windowMs: 900000, limit: 20, standardHeaders: "draft-7", legacyHeaders: false });
  const setupLimit = rateLimit({ windowMs: 900000, limit: 8, standardHeaders: "draft-7", legacyHeaders: false });

  async function makeCode(db, staffId, purpose, adminId) {
    const raw = token();
    await db.query(
      "insert into staff_setup_tokens(staff_id,token_hash,purpose,expires_at,created_by) values($1,$2,$3,now()+interval '30 minutes',$4)",
      [staffId, digest(raw), purpose, adminId]
    );
    return raw;
  }

  // Admin account list used by the Owner/Admin management panel.
  r.get("/admin/staff", requireAdmin, async (_req, res, next) => {
    try {
      const q = await pool.query(
        "select id,registered_name,username_normalized,setup_status,active,created_at,last_login_at from staff_accounts order by registered_name asc"
      );
      res.json({ staff: q.rows });
    } catch (e) { next(e); }
  });

  // Only the Owner may rename a Staff login. This changes auth metadata only.
  r.patch("/admin/staff/:staffId/username", requireAdmin, async (req, res, next) => {
    const username = norm(req.body?.username);
    if (req.auth.role !== "owner") return res.status(403).json({ error: "Only the Owner may change Staff usernames." });
    if (username.length < 2 || username.length > 80) return res.status(400).json({ error: "Username must be 2–80 characters." });
    const db = await pool.connect();
    try {
      await db.query("begin");
      const before = await db.query("select id,username_normalized from staff_accounts where id=$1 for update", [req.params.staffId]);
      if (!before.rowCount) { await db.query("rollback"); return res.status(404).json({ error: "Staff account not found." }); }
      const updated = await db.query(
        "update staff_accounts set username_normalized=$2,updated_at=now() where id=$1 returning id,registered_name,username_normalized,setup_status,active",
        [req.params.staffId, username]
      );
      await db.query(
        "insert into staff_security_events(staff_id,actor_admin_id,event_type,details) values($1,$2,'staff_username_changed',$3::jsonb)",
        [req.params.staffId, req.auth.userId, JSON.stringify({ previousUsername: before.rows[0].username_normalized, newUsername: username })]
      );
      await db.query("commit");
      res.json({ staff: updated.rows[0] });
    } catch (e) {
      await db.query("rollback");
      if (e.code === "23505") return res.status(409).json({ error: "That username is already in use." });
      next(e);
    } finally { db.release(); }
  });

  // Admin registers the exact display name. The one-time setup code prevents name-only account claiming.
  r.post("/admin/staff", requireAdmin, async (req, res, next) => {
    const name = String(req.body?.registeredName || "").trim().replace(/\s+/g, " ");
    if (name.length < 2 || name.length > 120) return res.status(400).json({ error: "Invalid registered name." });
    const db = await pool.connect();
    try {
      await db.query("begin");
      const q = await db.query(
        "insert into staff_accounts(registered_name,username_normalized,created_by) values($1,$2,$3) returning id,registered_name,setup_status",
        [name, norm(name), req.auth.userId]
      );
      const code = await makeCode(db, q.rows[0].id, "initial_setup", req.auth.userId);
      await db.query("insert into staff_security_events(staff_id,actor_admin_id,event_type) values($1,$2,'staff_registered')", [q.rows[0].id, req.auth.userId]);
      await db.query("commit");
      res.status(201).json({ staff: q.rows[0], oneTimeSetupCode: code });
    } catch (e) { await db.query("rollback"); next(e); } finally { db.release(); }
  });

  // First-time setup is allowed only for a pre-registered name plus Admin-issued, single-use code.
  r.post("/staff/activate", setupLimit, async (req, res, next) => {
    const username = norm(req.body?.username), code = String(req.body?.setupCode || "");
    const password = String(req.body?.password || ""), pin = String(req.body?.pin || "");
    if (!username || code.length < 20 || password.length < 10 || !validPin(pin))
      return res.status(400).json({ error: "Registered name, setup code, 10+ character password, and six-digit PIN are required." });
    const db = await pool.connect();
    try {
      await db.query("begin");
      const q = await db.query(
        "select s.id,t.id token_id from staff_accounts s join staff_setup_tokens t on t.staff_id=s.id where s.username_normalized=$1 and s.active=true and s.setup_status='pending' and t.purpose='initial_setup' and t.token_hash=$2 and t.consumed_at is null and t.expires_at>now() for update of s,t",
        [username, digest(code)]
      );
      if (!q.rowCount) { await db.query("rollback"); return res.status(403).json({ error: "Hindi valid ang registration/setup code. Kontakin ang Admin/Owner." }); }
      const id = q.rows[0].id;
      await db.query("update staff_accounts set password_hash=$2,pin_hash=$3,setup_status='active',updated_at=now() where id=$1", [id, await hash(password), await hash(pin)]);
      await db.query("update staff_setup_tokens set consumed_at=now() where id=$1", [q.rows[0].token_id]);
      await db.query("insert into staff_security_events(staff_id,event_type) values($1,'staff_first_setup_completed')", [id]);
      await db.query("commit");
      res.json({ ok: true });
    } catch (e) { await db.query("rollback"); next(e); } finally { db.release(); }
  });

  // Password step: only returns a five-minute PIN challenge, never a dashboard session.
  r.post("/staff/login/password", loginLimit, async (req, res, next) => {
    const username = norm(req.body?.username), password = String(req.body?.password || "");
    if (!username || !password) return res.status(400).json({ error: "Ilagay ang registered name at password." });
    try {
      const q = await pool.query("select id,password_hash,setup_status,active from staff_accounts where username_normalized=$1", [username]);
      const s = q.rows[0];
      if (!s || !s.active || s.setup_status !== "active" || !(await verify(password, s.password_hash)))
        return res.status(401).json({ error: "Hindi tama ang username/password o hindi pa registered at active ang account." });
      const challenge = token();
      await pool.query("insert into staff_auth_sessions(staff_id,token_hash,stage,expires_at) values($1,$2,'pin_pending',now()+interval '5 minutes')", [s.id, digest(challenge)]);
      res.json({ pinRequired: true, challengeToken: challenge, expiresInSeconds: 300 });
    } catch (e) { next(e); }
  });

  // PIN step: wrong PIN destroys the challenge; success issues a Staff-only session.
  r.post("/staff/login/pin", loginLimit, async (req, res, next) => {
    const challenge = String(req.body?.challengeToken || ""), pin = String(req.body?.pin || "");
    if (!challenge || !validPin(pin)) return res.status(400).json({ error: "Ilagay ang six-digit PIN." });
    const db = await pool.connect();
    try {
      await db.query("begin");
      const q = await db.query(
        "select a.id,a.staff_id,s.pin_hash from staff_auth_sessions a join staff_accounts s on s.id=a.staff_id where a.token_hash=$1 and a.stage='pin_pending' and a.expires_at>now() and s.active=true and s.setup_status='active' for update",
        [digest(challenge)]
      );
      if (!q.rowCount || !(await verify(pin, q.rows[0].pin_hash))) {
        if (q.rowCount) await db.query("delete from staff_auth_sessions where id=$1", [q.rows[0].id]);
        await db.query("commit");
        return res.status(401).json({ error: "Mali ang PIN. Bumalik sa username/password login." });
      }
      const id = q.rows[0].staff_id, session = token();
      await db.query("delete from staff_auth_sessions where id=$1", [q.rows[0].id]);
      await db.query(
        "insert into staff_auth_sessions(staff_id,token_hash,stage,expires_at) values($1,$2,'authenticated',now()+($3 || ' hours')::interval)",
        [id, digest(session), String(sessionHours)]
      );
      await db.query("update staff_accounts set last_login_at=now() where id=$1", [id]);
      await db.query("commit");
      res.json({ ok: true, sessionToken: session, expiresInHours: sessionHours });
    } catch (e) { await db.query("rollback"); next(e); } finally { db.release(); }
  });

  // Admin/Owner approves reset; Staff alone chooses the replacement password and PIN.
  r.post("/admin/staff/:staffId/reset", requireAdmin, async (req, res, next) => {
    const db = await pool.connect();
    try {
      await db.query("begin");
      const q = await db.query("select id from staff_accounts where id=$1 and active=true for update", [req.params.staffId]);
      if (!q.rowCount) { await db.query("rollback"); return res.status(404).json({ error: "Staff account not found." }); }
      await db.query("update staff_accounts set setup_status='reset_required',password_hash=null,pin_hash=null,updated_at=now() where id=$1", [req.params.staffId]);
      await db.query("delete from staff_auth_sessions where staff_id=$1", [req.params.staffId]);
      const code = await makeCode(db, req.params.staffId, "credential_reset", req.auth.userId);
      await db.query("insert into staff_security_events(staff_id,actor_admin_id,event_type) values($1,$2,'staff_credentials_reset_approved')", [req.params.staffId, req.auth.userId]);
      await db.query("commit");
      res.json({ ok: true, oneTimeResetCode: code });
    } catch (e) { await db.query("rollback"); next(e); } finally { db.release(); }
  });

  r.post("/staff/reset-credentials", setupLimit, async (req, res, next) => {
    const username = norm(req.body?.username), code = String(req.body?.resetCode || "");
    const password = String(req.body?.password || ""), pin = String(req.body?.pin || "");
    if (!username || code.length < 20 || password.length < 10 || !validPin(pin))
      return res.status(400).json({ error: "Registered name, reset code, 10+ character password, and six-digit PIN are required." });
    const db = await pool.connect();
    try {
      await db.query("begin");
      const q = await db.query(
        "select s.id,t.id token_id from staff_accounts s join staff_setup_tokens t on t.staff_id=s.id where s.username_normalized=$1 and s.active=true and s.setup_status='reset_required' and t.purpose='credential_reset' and t.token_hash=$2 and t.consumed_at is null and t.expires_at>now() for update of s,t",
        [username, digest(code)]
      );
      if (!q.rowCount) { await db.query("rollback"); return res.status(403).json({ error: "Hindi valid ang reset approval. Kontakin ang Admin/Owner." }); }
      const id = q.rows[0].id;
      await db.query("update staff_accounts set password_hash=$2,pin_hash=$3,setup_status='active',updated_at=now() where id=$1", [id, await hash(password), await hash(pin)]);
      await db.query("update staff_setup_tokens set consumed_at=now() where id=$1", [q.rows[0].token_id]);
      await db.query("insert into staff_security_events(staff_id,event_type) values($1,'staff_credentials_reset_completed')", [id]);
      await db.query("commit");
      res.json({ ok: true });
    } catch (e) { await db.query("rollback"); next(e); } finally { db.release(); }
  });

  r.post("/staff/logout", async (req, res, next) => {
    try {
      const t = bearer(req);
      if (t) await pool.query("delete from staff_auth_sessions where token_hash=$1 and stage='authenticated'", [digest(t)]);
      res.json({ ok: true });
    } catch (e) { next(e); }
  });
  return r;
}

export function requireStaffSession(pool) {
  return async (req, res, next) => {
    try {
      const t = bearer(req);
      if (!t) return res.status(401).json({ error: "Login required." });
      const q = await pool.query(
        "select s.id,s.registered_name from staff_auth_sessions a join staff_accounts s on s.id=a.staff_id where a.token_hash=$1 and a.stage='authenticated' and a.expires_at>now() and s.active=true and s.setup_status='active'",
        [digest(t)]
      );
      if (!q.rowCount) return res.status(401).json({ error: "Session expired. Mag-login ulit." });
      req.staff = { id: q.rows[0].id, registeredName: q.rows[0].registered_name };
      next();
    } catch (e) { next(e); }
  };
}
