import express from "express";
import { Pool } from "pg";
import { createRemoteJWKSet, jwtVerify } from "jose";
import rateLimit from "express-rate-limit";
import { createStaffAuthRouter } from "./staff-auth-router.mjs";
import { createStaffPurchaseRouter } from "./staff-purchase-router.mjs";

const required = ["DATABASE_URL", "NEON_AUTH_BASE_URL", "NEON_AUTH_JWKS_URL"];
for (const key of required) {
  if (!process.env[key]) throw new Error("Missing required environment variable: " + key);
}
const authIssuer = new URL(process.env.NEON_AUTH_BASE_URL).origin;
const jwks = createRemoteJWKSet(new URL(process.env.NEON_AUTH_JWKS_URL));
const allowedOrigins = new Set(
  String(process.env.ALLOWED_ORIGIN || "https://inetwifi.github.io")
    .split(",").map(x => x.trim()).filter(Boolean)
);
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: Number(process.env.PG_POOL_MAX || 10),
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
});
const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use((req, res, next) => {
  res.setHeader("Vary", "Origin");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type,Authorization");
  const origin = req.headers.origin;
  if (origin && !allowedOrigins.has(origin)) return res.status(403).json({ error: "Origin not allowed." });
  if (origin) res.setHeader("Access-Control-Allow-Origin", origin);
  if (req.method === "OPTIONS") return res.status(204).end();
  next();
});
app.use(express.json({ limit: "1mb", strict: true }));
app.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: "draft-7", legacyHeaders: false }));

function bearer(req) {
  const value = req.get("authorization") || "";
  return value.toLowerCase().startsWith("bearer ") ? value.slice(7).trim() : "";
}
async function verifiedIdentity(req) {
  const raw = bearer(req);
  if (!raw) return null;
  try {
    const result = await jwtVerify(raw, jwks, { issuer: authIssuer });
    return typeof result.payload.sub === "string" ? result.payload : null;
  } catch {
    return null;
  }
}
async function loadAppUser(payload) {
  if (!payload?.sub) return null;
  const q = await pool.query(
    'select a.id::text,a.email,a.display_name,a.role,a.active,u."emailVerified" as email_verified from public.app_users a join neon_auth."user" u on u.id=a.id where a.id=$1::uuid limit 1',
    [payload.sub]
  );
  const user = q.rows[0];
  if (!user || !user.active || !user.email_verified) return null;
  return { ...user, role: String(user.role || "").toLowerCase() };
}
async function requireAdmin(req, res, next) {
  try {
    const payload = await verifiedIdentity(req);
    if (!payload) return res.status(401).json({ error: "Verified Admin/Owner sign-in required." });
    const user = await loadAppUser(payload);
    if (!user || !["owner", "admin"].includes(user.role)) {
      return res.status(403).json({ error: "Admin/Owner authorization required." });
    }
    req.auth = { userId: user.id, email: user.email, role: user.role };
    next();
  } catch (error) { next(error); }
}

app.get("/health", async (_req, res) => {
  try {
    await pool.query("select 1");
    res.json({ service: "INET CARENDERIA API", status: "ok", database: "connected" });
  } catch {
    res.status(503).json({ service: "INET CARENDERIA API", status: "degraded", database: "unavailable" });
  }
});
app.get("/auth/me", async (req, res, next) => {
  try {
    const payload = await verifiedIdentity(req);
    const user = await loadAppUser(payload);
    if (!user) return res.status(401).json({ error: "Unauthorized." });
    res.json({ authenticated: true, user: { id: user.id, email: user.email, name: user.display_name, role: user.role } });
  } catch (error) { next(error); }
});

app.use("/api", createStaffAuthRouter({ pool, requireAdmin }));
app.use("/api", createStaffPurchaseRouter({ pool, requireAdmin }));

app.use((_req, res) => res.status(404).json({ error: "Not found." }));
app.use((error, _req, res, _next) => {
  // Keep SQL and token details out of client responses.
  console.error("INET CARENDERIA API error:", error?.message || error);
  if (res.headersSent) return;
  res.status(500).json({ error: "Internal server error." });
});

const port = Number(process.env.PORT || 10000);
const server = app.listen(port, "0.0.0.0", () => {
  console.log("INET CARENDERIA API listening on port " + port);
});
async function shutdown() {
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
