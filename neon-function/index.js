import { createRemoteJWKSet, jwtVerify } from "jose";

const allowedOrigins = new Set(["https://inetwifi.github.io"]);
let jwks;
let issuer;

function corsHeaders(origin) {
  const headers = {
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
  };
  if (origin && allowedOrigins.has(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}
const json = (data, status = 200, headers = {}) =>
  Response.json(data, { status, headers });

async function authenticate(request) {
  const auth = request.headers.get("authorization") || "";
  if (!auth.toLowerCase().startsWith("bearer ")) return null;
  try {
    if (!jwks) {
      const jwksUrl = process.env.NEON_AUTH_JWKS_URL;
      const baseUrl = process.env.NEON_AUTH_BASE_URL;
      if (!jwksUrl || !baseUrl) throw new Error("Neon Auth is not configured");
      jwks = createRemoteJWKSet(new URL(jwksUrl));
      issuer = new URL(baseUrl).origin;
    }
    const { payload } = await jwtVerify(auth.slice(7), jwks, { issuer });
    return typeof payload.sub === "string" && payload.sub ? payload : null;
  } catch {
    return null;
  }
}

const handler = {
  async fetch(request) {
    const origin = request.headers.get("origin");
    const headers = corsHeaders(origin);
    if (request.method === "OPTIONS") {
      if (origin && !allowedOrigins.has(origin)) return new Response(null, { status: 403 });
      return new Response(null, { status: 204, headers });
    }
    if (origin && !allowedOrigins.has(origin)) return json({ error: "Origin not allowed." }, 403, headers);

    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      return json({
        service: "INET CARENDERIA API",
        status: "ok",
        environment: "test",
        authentication: "Neon Auth JWT verification enabled",
        database: "not yet connected"
      }, 200, headers);
    }
    if (request.method === "GET" && url.pathname === "/auth/me") {
      const payload = await authenticate(request);
      if (!payload) return json({ error: "Unauthorized." }, 401, headers);
      return json({
        authenticated: true,
        user: {
          id: payload.sub,
          email: typeof payload.email === "string" ? payload.email : null
        },
        authorization: "role mapping not yet enabled"
      }, 200, headers);
    }
    if (request.method === "GET" && url.pathname === "/protected/test") {
      const payload = await authenticate(request);
      if (!payload) return json({ error: "Unauthorized." }, 401, headers);
      return json({ ok: true, subject: payload.sub, message: "JWT verified." }, 200, headers);
    }
    return json({ error: "Not found." }, 404, headers);
  }
};
export default handler;
