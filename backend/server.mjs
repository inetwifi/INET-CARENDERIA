import express from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import pg from "pg";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { createStaffAuthRouter } from "./staff-auth-router.mjs";
import { createBusinessRouter } from "./business-router.mjs";
import { createAdminPinRouter, verifyAdminPinSession } from "./admin-pin-router.mjs";

const { Pool } = pg;
const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
app.use(express.json({ limit: "256kb", strict: true }));

const allowedOrigins = new Set(
  String(process.env.CORS_ORIGINS || "https://inetwifi.github.io")
    .split(",").map(v => v.trim()).filter(Boolean)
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
  res.setHeader("Access-Control-Allow-Headers", "Authorization,Content-Type,X-Admin-PIN-Session");
  if (req.method === "OPTIONS") return res.status(204).end();
  next();
});
app.use("/", rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: "draft-7", legacyHeaders: false }));

const databaseUrl = process.env.DATABASE_URL;
const authBaseUrl = process.env.NEON_AUTH_BASE_URL;
const jwksUrl = process.env.NEON_AUTH_JWKS_URL;
const pool = databaseUrl ? new Pool({
  connectionString: databaseUrl,
  max: 10,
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
  res.status(database === "unavailable" ? 503 : 200).json({
    service: "INET CARENDERIA API",
    status: database === "unavailable" ? "degraded" : "ok",
    database,
    authentication: authBaseUrl && jwksUrl ? "configured" : "not_configured"
  });
});
app.get("/auth/me", authenticate, (req, res) => {
  res.json({ authenticated: true, user: { id: req.auth.userId, email: req.auth.email, name: req.auth.displayName, role: req.auth.role } });
});
app.use("/", (req, res, next) => {
  if (!pool) return res.status(503).json({ error: "Database connection is not configured." });
  next();
});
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
