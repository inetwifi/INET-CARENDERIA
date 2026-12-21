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
import { lookupIpProxy } from "./proxy.js";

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
    const found = await pool.query("SELECT id,username,password_hash,role,is_active,pin_hash FROM app_users WHERE username=$1", [username]);
    const user = found.rows[0];
    const valid = user && user.is_active && await argon2.verify(user.password_hash, password).catch(() => false);
    if (!valid) {
      await audit(req, user?.id, "login_failed");
      return res.status(401).json({error:"Invalid username or password"});
    }
    if (!user.pin_hash) {
      await audit(req, user.id, "login_blocked_pin_not_configured");
      return res.status(403).json({error:"Six-digit PIN is not configured for this account. Contact the Owner."});
    }
    const challenge = randomToken();
    await pool.query("DELETE FROM app_login_challenges WHERE user_id=$1 OR expires_at<now()", [user.id]);
    await pool.query("INSERT INTO app_login_challenges(user_id,token_hash,attempts,expires_at) VALUES($1,$2,0,now()+interval '5 minutes')", [user.id,tokenHash(challenge)]);
    await audit(req, user.id, "login_password_success_pin_required");
    res.json({requiresPin:true,challengeToken:challenge,expiresInSeconds:300});
  } catch(e) { next(e); }
});
const pinLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: "draft-7", legacyHeaders: false, message: { error: "Too many PIN attempts. Try again later." } });
app.post("/api/auth/verify-pin", pinLimiter, async (req,res,next) => {
  try {
    const challenge = String(req.body?.challengeToken || "");
    const pin = String(req.body?.pin || "");
    if (!challenge || challenge.length > 200 || !/^\d{6}$/.test(pin)) return res.status(400).json({error:"Enter exactly six digits."});
    const result = await pool.query(
      `SELECT c.id AS challenge_id,c.user_id,c.attempts,u.username,u.role,u.is_active,u.pin_hash
       FROM app_login_challenges c JOIN app_users u ON u.id=c.user_id
       WHERE c.token_hash=$1 AND c.expires_at>now()`,
      [tokenHash(challenge)]
    );
    const row = result.rows[0];
    if (!row || !row.is_active || !row.pin_hash) return res.status(401).json({error:"Login expired. Return to username and password."});
    const validPin = await argon2.verify(row.pin_hash,pin).catch(() => false);
    if (!validPin) {
      await pool.query("UPDATE app_login_challenges SET attempts=attempts+1 WHERE id=$1",[row.challenge_id]);
      await audit(req,row.user_id,"login_pin_failed",{attempt_number:Number(row.attempts)+1});
      const [geo, proxy] = await Promise.all([lookupIpLocation(req.ip), lookupIpProxy(req.ip)]);
      const geoMetadata = geo ? {
        geo_country:geo.country||null,geo_region:geo.region||null,geo_city:geo.city||null,
        geo_latitude:geo.latitude??null,geo_longitude:geo.longitude??null,
        geo_accuracy_radius_km:geo.accuracyRadiusKm??null,geo_provider:geo.provider
      } : {geo_status:"unavailable_or_private_ip"};
      const proxyMetadata = proxy ? {
        proxy_status:proxy.status, proxy_detected:proxy.isProxy ?? null,
        proxy_data_center:proxy.isDataCenter ?? null, proxy_type:proxy.proxyType || null,
        proxy_isp:proxy.isp || null, proxy_domain:proxy.domain || null,
        proxy_asn:proxy.asn || null, proxy_as:proxy.as || null,
        proxy_provider:proxy.provider || null, proxy_last_seen:proxy.lastSeen || null,
        proxy_threat:proxy.threat || null, proxy_fraud_score:proxy.fraudScore ?? null,
        proxy_database_package:proxy.databasePackage || null,
        proxy_database_version:proxy.databaseVersion || null,
        vpn_status:proxy.vpnStatus || "unknown"
      } : {proxy_status:"unavailable",vpn_status:"unknown"};
      await audit(req,row.user_id,"login_pin_failed_location",{...geoMetadata,...proxyMetadata});
      try {
        const alert = await sendOwnerPinAlert({username:row.username,ip:req.ip,userAgent:req.get("user-agent")||"unknown",geo,proxy});
        if(alert.sent) await audit(req,row.user_id,"owner_sms_security_alert_sent");
        else if(alert.reason==="not_configured") await audit(req,row.user_id,"owner_sms_alert_not_configured");
      } catch(alertError) {
        console.error("Failed PIN SMS alert error:",alertError?.message||"unknown");
        await audit(req,row.user_id,"owner_sms_security_alert_failed");
      }
      await pool.query("DELETE FROM app_login_challenges WHERE id=$1",[row.challenge_id]);
      return res.status(401).json({error:"Incorrect PIN. Start again with username and password.",restartLogin:true});
    }
    await pool.query("DELETE FROM app_login_challenges WHERE id=$1",[row.challenge_id]);
    const token=randomToken();
    const csrfToken=randomToken(24);
    await pool.query("INSERT INTO app_sessions(user_id,token_hash,csrf_token,expires_at) VALUES($1,$2,$3,now()+interval '8 hours')",[row.user_id,tokenHash(token),csrfToken]);
    res.cookie(cookieName,token,cookieOptions());
    await audit(req,row.user_id,"login_success");
    res.json({user:{id:row.user_id,username:row.username,role:row.role},csrfToken});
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
       WHERE event_type='login_pin_failed_location'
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
      proxyStatus: row.metadata.proxy_status || "unknown",
      proxyDetected: row.metadata.proxy_detected ?? null,
      proxyType: row.metadata.proxy_type || null,
      proxyIsp: row.metadata.proxy_isp || null,
      proxyProvider: row.metadata.proxy_provider || null,
      vpnStatus: row.metadata.vpn_status || "unknown",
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
