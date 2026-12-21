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
export function decryptTotpSecret(payload) {
  const keyText = process.env.TOTP_ENCRYPTION_KEY || "";
  if (!keyText) throw new Error("TOTP_ENCRYPTION_KEY is required for MFA-enabled accounts");
  const key = Buffer.from(keyText, "base64");
  if (key.length !== 32) throw new Error("TOTP_ENCRYPTION_KEY must be a base64-encoded 32-byte key");
  const [ivText, tagText, dataText] = String(payload || "").split(".");
  if (!ivText || !tagText || !dataText) throw new Error("Invalid encrypted TOTP secret");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivText, "base64url"));
  decipher.setAuthTag(Buffer.from(tagText, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(dataText, "base64url")), decipher.final()]).toString("utf8");
}
export function cookieOptions() {
  return { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/", maxAge: 8 * 60 * 60 * 1000 };
}
