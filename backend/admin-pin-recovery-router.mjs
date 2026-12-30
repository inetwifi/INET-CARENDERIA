import express from "express";
import crypto from "node:crypto";
import rateLimit from "express-rate-limit";

const tokenHash = value => crypto.createHash("sha256").update(value).digest("hex");
const otpHash = (pepper, value) => crypto.createHmac("sha256", pepper).update(value).digest("hex");
const randomToken = () => crypto.randomBytes(32).toString("base64url");
const validPin = value => /^\\d{6}$/.test(String(value || ""));

export function createAdminPinRecoveryRouter({ pool, verifyOtp, ownerEmail, pepper }) {
  const router = express.Router();
  const email = String(ownerEmail || "").trim().toLowerCase();
  const secret = String(pepper || "");
  const verifyLimit = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 5,
    standardHeaders: "draft-7", legacyHeaders: false,
    message: { error: "Too many recovery attempts. Try again later." }
  });
  const resetLimit = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 5,
    standardHeaders: "draft-7", legacyHeaders: false,
    message: { error: "Too many PIN reset attempts. Try again later." }
  });
  router.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store, max-age=0");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Referrer-Policy", "no-referrer");
    next();
  });

  router.post("/auth/admin-pin/recovery/verify", verifyLimit, async (req, res, next) => {
    const otp = String(req.body?.otp || "");
    if (!/^\\d{6}$/.test(otp)) return res.status(400).json({ error: "Enter the six-digit email code." });
    if (!email || secret.length < 32 || typeof verifyOtp !== "function")
      return res.status(503).json({ error: "PIN recovery is not configured." });
    try {
      // The SDK validates the code with Neon Auth; no raw OTP is persisted.
      const valid = await verifyOtp(email, otp);
      if (!valid) return res.status(401).json({ error: "The email code is invalid or expired." });

      const client = await pool.connect();
      try {
        await client.query("begin");
        const owner = await client.query(
          `select a.id
             from public.app_users a
             join neon_auth."user" u on u.id::text=a.auth_subject
            where lower(a.email)=lower($1) and lower(u.email)=lower($1)
              and u."emailVerified"=true and a.role='owner' and a.active=true
            for update of a`,
          [email]
        );
        if (!owner.rowCount) {
          await client.query("rollback");
          return res.status(403).json({ error: "Verified active Owner account not found." });
        }
        const pin = await client.query("select 1 from admin_pin_credentials where user_id=$1", [owner.rows[0].id]);
        if (!pin.rowCount) {
          await client.query("rollback");
          return res.status(409).json({ error: "Admin PIN has not been enrolled for this Owner account." });
        }
        const otpDigest = otpHash(secret, otp);
        const replay = await client.query(
          "select 1 from admin_pin_recovery_tokens where user_id=$1 and otp_digest=$2 and expires_at>now()",
          [owner.rows[0].id, otpDigest]
        );
        if (replay.rowCount) {
          await client.query("rollback");
          return res.status(409).json({ error: "This email code has already been used for PIN recovery." });
        }
        await client.query(
          "update admin_pin_recovery_tokens set revoked_at=now() where user_id=$1 and consumed_at is null and revoked_at is null",
          [owner.rows[0].id]
        );
        const raw = randomToken();
        await client.query(
          "insert into admin_pin_recovery_tokens(user_id,otp_digest,token_hash,expires_at) values($1,$2,$3,now()+interval '5 minutes')",
          [owner.rows[0].id, otpDigest, tokenHash(raw)]
        );
        await client.query(
          "insert into admin_pin_security_events(user_id,event_type,detail) values($1,'pin_recovery_verified','{}'::jsonb)",
          [owner.rows[0].id]
        );
        await client.query("commit");
        return res.json({ ok: true, recoveryToken: raw, expiresInSeconds: 300 });
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
    } catch (error) { next(error); }
  });

  router.post("/auth/admin-pin/recovery/reset", resetLimit, async (req, res, next) => {
    const recoveryToken = String(req.body?.recoveryToken || "");
    const pin = String(req.body?.pin || "");
    if (!recoveryToken || !validPin(pin))
      return res.status(400).json({ error: "A valid recovery token and six-digit PIN are required." });
    const client = await pool.connect();
    try {
      await client.query("begin");
      const token = await client.query(
        `select r.id,r.user_id
           from admin_pin_recovery_tokens r
           join public.app_users a on a.id=r.user_id
          where r.token_hash=$1 and r.consumed_at is null and r.revoked_at is null
            and r.expires_at>now() and a.role='owner' and a.active=true
          for update of r,a`,
        [tokenHash(recoveryToken)]
      );
      if (!token.rowCount) {
        await client.query("rollback");
        return res.status(401).json({ error: "Recovery token is invalid, expired, or already used." });
      }
      const userId = token.rows[0].user_id;
      const credential = await client.query(
        "update admin_pin_credentials set pin_hash=$2,failed_attempts=0,locked_until=null,updated_at=now() where user_id=$1 returning user_id",
        [userId, await (await import("./admin-pin-router.mjs")).hashAdminPin(pin)]
      );
      if (!credential.rowCount) {
        await client.query("rollback");
        return res.status(409).json({ error: "Admin PIN enrollment was not found." });
      }
      const revoked = await client.query(
        "update admin_pin_sessions set revoked_at=now() where user_id=$1 and revoked_at is null",
        [userId]
      );
      await client.query("update admin_pin_recovery_tokens set consumed_at=now() where id=$1", [token.rows[0].id]);
      await client.query(
        "insert into admin_pin_security_events(user_id,event_type,detail) values($1,'pin_reset',$2::jsonb)",
        [userId, JSON.stringify({ revoked_sessions: revoked.rowCount, recovery_method: "email_otp" })]
      );
      await client.query("commit");
      return res.json({ ok: true, message: "Admin PIN reset successfully. Sign in again and use the new PIN." });
    } catch (error) {
      await client.query("rollback");
      next(error);
    } finally { client.release(); }
  });

  return router;
}
