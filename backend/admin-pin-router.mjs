import express from "express";
import crypto from "node:crypto";
import { promisify } from "node:util";
import rateLimit from "express-rate-limit";

const scrypt = promisify(crypto.scrypt);
const digest = value => crypto.createHash("sha256").update(value).digest("hex");
const randomToken = () => crypto.randomBytes(32).toString("base64url");
const validPin = value => /^\d{6}$/.test(String(value || ""));
export async function hashAdminPin(pin) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(pin, salt, 64);
  return "scrypt:" + salt.toString("hex") + ":" + Buffer.from(key).toString("hex");
}
export async function verifyAdminPin(pin, encoded) {
  if (!encoded || !encoded.startsWith("scrypt:")) return false;
  const [, salt, hex] = encoded.split(":");
  const expected = Buffer.from(hex || "", "hex");
  if (!salt || expected.length !== 64) return false;
  const actual = Buffer.from(await scrypt(pin, Buffer.from(salt, "hex"), 64));
  return crypto.timingSafeEqual(actual, expected);
}

export function createAdminPinRouter({ pool, authenticate }) {
  const router = express.Router();
  router.use(authenticate);
  // PIN challenges and session tokens must never be cached by browsers or intermediaries.
  router.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store, max-age=0");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Referrer-Policy", "no-referrer");
    next();
  });
  const pinChallengeLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { error: "Too many PIN attempts. Wait 15 minutes before trying again." }
  });
  const pinEnrollLimit = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 5,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { error: "Too many PIN enrollment attempts. Try again later." }
  });

  router.get("/auth/admin-pin/status", async (req, res, next) => {
    try {
      const q = await pool.query(
        "select exists(select 1 from admin_pin_credentials where user_id=$1) as enrolled from app_users where id=$1 and role in ('owner','admin') and active=true",
        [req.auth.userId]
      );
      if (!q.rowCount) return res.status(403).json({ error: "Owner/Admin access required." });
      res.json({ enrolled: q.rows[0].enrolled });
    } catch (e) { next(e); }
  });

  router.post("/auth/admin-pin/enroll", pinEnrollLimit, async (req, res, next) => {
    const pin = String(req.body?.pin || "");
    if (!validPin(pin)) return res.status(400).json({ error: "PIN must contain exactly six digits." });
    const client = await pool.connect();
    try {
      await client.query("begin");
      const user = await client.query("select id from app_users where id=$1 and role in ('owner','admin') and active=true for update", [req.auth.userId]);
      if (!user.rowCount) { await client.query("rollback"); return res.status(403).json({ error: "Owner/Admin access required." }); }
      const exists = await client.query("select 1 from admin_pin_credentials where user_id=$1", [req.auth.userId]);
      if (exists.rowCount) { await client.query("rollback"); return res.status(409).json({ error: "PIN is already enrolled. Use the separate verified recovery process to reset it." }); }
      await client.query("insert into admin_pin_credentials(user_id,pin_hash) values($1,$2)", [req.auth.userId, await hashAdminPin(pin)]);
      await client.query("insert into admin_pin_security_events(user_id,event_type) values($1,'pin_enrolled')", [req.auth.userId]);
      await client.query("commit");
      res.status(201).json({ ok: true });
    } catch (e) { await client.query("rollback"); next(e); } finally { client.release(); }
  });

  router.post("/auth/admin-pin/challenge", pinChallengeLimit, async (req, res, next) => {
    try {
      // Prune only this user's stale PIN artifacts; preserve security-event history.
      await pool.query(
        "delete from admin_pin_challenges where user_id=$1 and ((expires_at < now()-interval '1 day') or (consumed_at < now()-interval '1 day'))",
        [req.auth.userId]
      );
      await pool.query(
        "delete from admin_pin_sessions where user_id=$1 and ((expires_at < now()-interval '30 days') or (revoked_at < now()-interval '30 days'))",
        [req.auth.userId]
      );
      const q = await pool.query("select p.locked_until from admin_pin_credentials p join app_users u on u.id=p.user_id where p.user_id=$1 and u.active=true and u.role in ('owner','admin')", [req.auth.userId]);
      if (!q.rowCount) return res.status(409).json({ error: "Admin PIN enrollment is required." });
      if (q.rows[0].locked_until && new Date(q.rows[0].locked_until) > new Date())
        return res.status(423).json({ error: "PIN temporarily locked. Try again after the lockout period." });
      const raw = randomToken();
      await pool.query("insert into admin_pin_challenges(user_id,token_hash,expires_at) values($1,$2,now()+interval '5 minutes')", [req.auth.userId, digest(raw)]);
      await pool.query("insert into admin_pin_security_events(user_id,event_type) values($1,'pin_challenge_started')", [req.auth.userId]);
      res.json({ challengeToken: raw, expiresInSeconds: 300 });
    } catch (e) { next(e); }
  });

  router.post("/auth/admin-pin/verify", pinChallengeLimit, async (req, res, next) => {
    const challenge = String(req.body?.challengeToken || "");
    const pin = String(req.body?.pin || "");
    if (!challenge || !validPin(pin)) return res.status(400).json({ error: "Enter the six-digit PIN." });
    const client = await pool.connect();
    try {
      await client.query("begin");
      const q = await client.query(
        "select c.id challenge_id,p.pin_hash,p.failed_attempts,p.locked_until from admin_pin_challenges c join admin_pin_credentials p on p.user_id=c.user_id join app_users u on u.id=c.user_id where c.user_id=$1 and c.token_hash=$2 and c.consumed_at is null and c.expires_at>now() and u.active=true and u.role in ('owner','admin') for update of c,p",
        [req.auth.userId, digest(challenge)]
      );
      if (!q.rowCount) { await client.query("rollback"); return res.status(401).json({ error: "PIN challenge expired. Start login again." }); }
      const record = q.rows[0];
      if (record.locked_until && new Date(record.locked_until) > new Date()) {
        await client.query("rollback");
        return res.status(423).json({ error: "PIN temporarily locked. Try again later." });
      }
      const valid = await verifyAdminPin(pin, record.pin_hash);
      await client.query("update admin_pin_challenges set consumed_at=now() where id=$1", [record.challenge_id]);
      if (!valid) {
        const attempts = Number(record.failed_attempts || 0) + 1;
        const locked = attempts >= 5;
        await client.query(
          "update admin_pin_credentials set failed_attempts=$2,locked_until=case when $3 then now()+interval '15 minutes' else null end,updated_at=now() where user_id=$1",
          [req.auth.userId, locked ? 0 : attempts, locked]
        );
        await client.query("insert into admin_pin_security_events(user_id,event_type,detail) values($1,$2,$3::jsonb)", [req.auth.userId, locked ? "pin_lockout" : "pin_failed", JSON.stringify({ attempts: locked ? 5 : attempts })]);
        await client.query("commit");
        return res.status(locked ? 423 : 401).json({ error: locked ? "Too many incorrect PIN attempts. Access is locked for 15 minutes." : "Incorrect PIN. Start a new PIN challenge and try again." });
      }
      const rawSession = randomToken();
      await client.query("update admin_pin_credentials set failed_attempts=0,locked_until=null,updated_at=now() where user_id=$1", [req.auth.userId]);
      await client.query("insert into admin_pin_sessions(user_id,token_hash,expires_at) values($1,$2,now()+interval '8 hours')", [req.auth.userId, digest(rawSession)]);
      await client.query("insert into admin_pin_security_events(user_id,event_type) values($1,'pin_verified')", [req.auth.userId]);
      await client.query("commit");
      res.json({ ok: true, adminPinSession: rawSession, expiresInHours: 8 });
    } catch (e) { await client.query("rollback"); next(e); } finally { client.release(); }
  });


  // Password recovery session revocation is atomic and scoped to the authenticated Owner/Admin.
  // This endpoint does not reset the PIN and does not modify business records.
  router.post("/auth/admin-pin/revoke-sessions", async (req, res, next) => {
    const client = await pool.connect();
    try {
      await client.query("begin");
      const user = await client.query(
        "select id from app_users where id=$1 and role in ('owner','admin') and active=true for update",
        [req.auth.userId]
      );
      if (!user.rowCount) {
        await client.query("rollback");
        return res.status(403).json({ error: "Owner/Admin access required." });
      }
      const revoked = await client.query(
        "update admin_pin_sessions set revoked_at=now() where user_id=$1 and revoked_at is null and expires_at>now()",
        [req.auth.userId]
      );
      await client.query(
        "insert into admin_pin_security_events(user_id,event_type,detail) values($1,'pin_session_revoked',$2::jsonb)",
        [req.auth.userId, JSON.stringify({ reason: "password_recovery", revoked_sessions: revoked.rowCount })]
      );
      await client.query("commit");
      res.json({ ok: true, revokedSessions: revoked.rowCount });
    } catch (e) {
      await client.query("rollback");
      next(e);
    } finally {
      client.release();
    }
  });

  router.post("/auth/admin-pin/logout", async (req, res, next) => {
    try {
      const token = String(req.body?.adminPinSession || "");
      if (token) {
        await pool.query("update admin_pin_sessions set revoked_at=now() where user_id=$1 and token_hash=$2 and revoked_at is null", [req.auth.userId, digest(token)]);
        await pool.query("insert into admin_pin_security_events(user_id,event_type) values($1,'pin_session_revoked')", [req.auth.userId]);
      }
      res.json({ ok: true });
    } catch (e) { next(e); }
  });
  return router;
}

export async function verifyAdminPinSession(pool, userId, token) {
  if (!token) return false;
  const q = await pool.query(
    "select 1 from admin_pin_sessions where user_id=$1 and token_hash=$2 and revoked_at is null and expires_at>now()",
    [userId, digest(token)]
  );
  return Boolean(q.rowCount);
}
