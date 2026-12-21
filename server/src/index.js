import "dotenv/config";
import express from "express";
import helmet from "helmet";
import cors from "cors";
import rateLimit from "express-rate-limit";
import argon2 from "argon2";
import { authenticator } from "otplib";
import { pool } from "./db.js";
import { randomToken, tokenHash, safeEqual, cookieOptions, decryptTotpSecret } from "./security.js";
import { sendOwnerPinAlert } from "./alerts.js";
import { lookupIpLocation } from "./geoip.js";

const app = express();
const port = Number(process.env.PORT || 8080);
const production = process.env.NODE_ENV === "production";
if (production && (!process.env.APP_ORIGIN || !process.env.SESSION_PEPPER || process.env.SESSION_PEPPER.length < 32)) {
  throw new Error("APP_ORIGIN and a 32+ character SESSION_PEPPER are required in production");
}
if (process.env.TRUST_PROXY === "1") app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use(helmet({ crossOriginEmbedderPolicy: false }));
app.use(cors({ origin: process.env.APP_ORIGIN || "http://localhost:5173", credentials: true, methods: ["GET","POST"], allowedHeaders: ["Content-Type","X-CSRF-Token"] }));
app.use(express.json({ limit: "20kb", type: "application/json" }));

const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 8, standardHeaders: "draft-7", legacyHeaders: false, message: { error: "Too many login attempts. Try again later." } });
const cookieName = production ? "__Host-inet_session" : "inet_session";
function parseCookies(req) {
  return Object.fromEntries((req.headers.cookie || "").split(";").map(v => v.trim()).filter(Boolean).map(v => {
    const i = v.indexOf("="); return [decodeURIComponent(v.slice(0,i)), decodeURIComponent(v.slice(i+1))];
  }));
}
async function audit(req, actorId, event, metadata = {}) {
  await pool.query("INSERT INTO security_audit(actor_user_id,event_type,ip_address,user_agent,metadata) VALUES($1,$2,$3,$4,$5)", [actorId || null, event, req.ip, req.get("user-agent") || "", metadata]);
}
async function auth(req,res,next) {
  try {
    const token = parseCookies(req)[cookieName];
    if (!token) return res.status(401).json({error:"Authentication required"});
    const result = await pool.query(`SELECT s.id AS session_id,s.csrf_token,u.id,u.username,u.role,u.is_active
      FROM app_sessions s JOIN app_users u ON u.id=s.user_id
      WHERE s.token_hash=$1 AND s.expires_at>now()`, [tokenHash(token)]);
    const row = result.rows[0];
    if (!row || !row.is_active) return res.status(401).json({error:"Session expired"});
    req.user = { id: row.id, username: row.username, role: row.role };
    req.session = { id: row.session_id, csrf: row.csrf_token };
    next();
  } catch (e) { next(e); }
}
function csrf(req,res,next) {
  if (!safeEqual(req.get("X-CSRF-Token"), req.session?.csrf)) return res.status(403).json({error:"CSRF validation failed"});
  next();
}
function allow(...roles) {
  return (req,res,next) => roles.includes(req.user.role) ? next() : res.status(403).json({error:"Forbidden"});
}
app.get("/health", async (_req,res) => {
  await pool.query("SELECT 1");
  res.json({ status:"ok", database:"connected" });
});
app.post("/api/auth/login", loginLimiter, async (req,res,next) => {
  try {
    const username = String(req.body?.username || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    if (!username || !password || username.length > 80 || password.length > 256) return res.status(400).json({error:"Invalid username or password"});
    const found = await pool.query("SELECT id,username,password_hash,role,is_active,totp_secret_enc,totp_enabled FROM app_users WHERE username=$1", [username]);
    const user = found.rows[0];
    const valid = user && user.is_active && await argon2.verify(user.password_hash, password).catch(() => false);
    if (!valid) {
      await audit(req, user?.id, "login_failed");
      return res.status(401).json({error:"Invalid username or password"});
    }
    if (user.totp_enabled) {
      const otp = String(req.body?.otp || "");
      if (!/^\\d{6}$/.test(otp) || !user.totp_secret_enc || !authenticator.check(otp, decryptTotpSecret(user.totp_secret_enc))) {
        await audit(req, user.id, "login_mfa_failed", {
          attempted_username: username,
          ip: req.ip,
          user_agent: String(req.get("user-agent") || "").slice(0, 300)
        });
        const geo = await lookupIpLocation(req.ip);
        const geoMetadata = geo ? {
          geo_country: geo.country || null,
          geo_region: geo.region || null,
          geo_city: geo.city || null,
          geo_latitude: geo.latitude ?? null,
          geo_longitude: geo.longitude ?? null,
          geo_accuracy_radius_km: geo.accuracyRadiusKm ?? null,
          geo_provider: geo.provider
        } : { geo_status: "unavailable_or_private_ip" };
        await audit(req, user.id, "login_mfa_failed_location", geoMetadata);
        try {
          const alert = await sendOwnerPinAlert({
            username,
            ip: req.ip,
            userAgent: req.get("user-agent") || "unknown",
            geo
          });
          if (alert.sent) await audit(req, user.id, "owner_sms_security_alert_sent");
          else if (alert.reason === "not_configured") await audit(req, user.id, "owner_sms_alert_not_configured");
        } catch (alertError) {
          console.error("Failed PIN SMS alert error:", alertError?.message || "unknown");
          await audit(req, user.id, "owner_sms_security_alert_failed");
        }
        return res.status(401).json({error:"Incorrect PIN. Returning to login."});
      }
    }
    const token = randomToken();
    const csrfToken = randomToken(24);
    await pool.query("INSERT INTO app_sessions(user_id,token_hash,csrf_token,expires_at) VALUES($1,$2,$3,now()+interval '8 hours')", [user.id, tokenHash(token), csrfToken]);
    res.cookie(cookieName, token, cookieOptions());
    await audit(req, user.id, "login_success");
    res.json({ user:{ id:user.id, username:user.username, role:user.role }, csrfToken });
  } catch(e) { next(e); }
});
app.get("/api/auth/me", auth, (req,res) => res.json({ user:req.user, csrfToken:req.session.csrf }));
app.post("/api/auth/logout", auth, csrf, async (req,res,next) => {
  try {
    await pool.query("DELETE FROM app_sessions WHERE id=$1", [req.session.id]);
    await audit(req, req.user.id, "logout");
    res.clearCookie(cookieName, { ...cookieOptions(), maxAge: undefined });
    res.status(204).end();
  } catch(e) { next(e); }
});
app.get("/api/owner/security/audit", auth, allow("owner"), async (_req,res,next) => {
  try {
    const result = await pool.query("SELECT event_type,ip_address,user_agent,metadata,created_at FROM security_audit ORDER BY created_at DESC LIMIT 100");
    res.json({ events:result.rows });
  } catch(e) { next(e); }
});
app.get("/api/owner/security/failed-pin-locations", auth, allow("owner"), async (_req,res,next) => {
  try {
    const result = await pool.query(
      `SELECT id,ip_address,metadata,created_at
       FROM security_audit
       WHERE event_type='login_mfa_failed_location'
         AND metadata ? 'geo_latitude'
         AND metadata ? 'geo_longitude'
       ORDER BY created_at DESC
       LIMIT 100`
    );
    const events = result.rows.map((row) => ({
      id: row.id,
      ip: row.ip_address,
      city: row.metadata.geo_city || null,
      region: row.metadata.geo_region || null,
      country: row.metadata.geo_country || null,
      latitude: row.metadata.geo_latitude,
      longitude: row.metadata.geo_longitude,
      accuracyRadiusKm: row.metadata.geo_accuracy_radius_km,
      provider: row.metadata.geo_provider,
      createdAt: row.created_at
    }));
    res.json({
      warning: "Approximate IP network location only; not a person's precise location.",
      events
    });
  } catch(e) { next(e); }
});
app.get("/api/owner/security/users", auth, allow("owner"), async (_req,res,next) => {
  try {
    const result = await pool.query("SELECT id,username,role,is_active,totp_enabled,created_at FROM app_users ORDER BY created_at");
    res.json({ users:result.rows });
  } catch(e) { next(e); }
});
app.use((err,_req,res,_next) => {
  console.error("API error:", err?.message || "unknown");
  res.status(500).json({error:"Internal server error"});
});
app.listen(port, () => console.log(`INET CARENDERIA API listening on port ${port}`));
