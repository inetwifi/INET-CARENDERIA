import crypto from "node:crypto";
export function randomToken(bytes = 32) { return crypto.randomBytes(bytes).toString("base64url"); }
export function tokenHash(token) {
  const pepper = process.env.SESSION_PEPPER;
  if (!pepper || pepper.length < 32) throw new Error("SESSION_PEPPER must be at least 32 characters");
  return crypto.createHmac("sha256", pepper).update(token).digest("hex");
}
export function safeEqual(a, b) {
  const aa = Buffer.from(String(a ?? ""));
  const bb = Buffer.from(String(b ?? ""));
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
}
export function cookieOptions() {
  return { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/", maxAge: 8 * 60 * 60 * 1000 };
}
