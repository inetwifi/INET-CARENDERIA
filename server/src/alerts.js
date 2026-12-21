import { pool } from "./db.js";

function configured() {
  return Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN &&
    process.env.TWILIO_FROM_NUMBER && process.env.OWNER_ALERT_PHONE);
}
export async function sendOwnerPinAlert({ username, ip, userAgent, geo }) {
  if (!configured()) {
    console.warn("PIN alert not sent: SMS provider is not configured.");
    return { sent: false, reason: "not_configured" };
  }
  const dedupeKey = "owner";
  const recent = await pool.query(
    "SELECT 1 FROM security_alert_dispatch WHERE alert_type='failed_pin_sms' AND dedupe_key=$1 AND sent_at > now()-interval '10 minutes' LIMIT 1",
    [dedupeKey]
  );
  if (recent.rowCount) return { sent: false, reason: "cooldown" };

  const safeUser = String(username || "unknown").replace(/[^a-zA-Z0-9._@-]/g, "").slice(0, 32) || "unknown";
  const safeIp = String(ip || "unavailable").slice(0, 64);
  const safeAgent = String(userAgent || "unknown").replace(/[\r\n]/g, " ").slice(0, 90);
  const message = [
    "INET CARENDERIA SECURITY WARNING",
    "Failed PIN verification detected.",
    `Account: ${safeUser}`,
    `IP: ${safeIp}`,
    `Device/Browser: ${safeAgent}`,
    `Approx. location: ${geo ? [geo.city, geo.region, geo.country].filter(Boolean).join(", ") : "Unavailable"}`,
    `Accuracy radius: ${geo?.accuracyRadiusKm != null ? geo.accuracyRadiusKm + " km" : "Not available"}`,
    `Map (approx.): ${geo?.latitude != null && geo?.longitude != null ? "https://www.google.com/maps/search/?api=1&query=" + geo.latitude + "," + geo.longitude : "Not available"}`,
    "Location is an estimate, not a person/address.",
    `Time: ${new Date().toISOString()}`,
    "If this wasn't you, secure your account and review the security log."
  ].join("\n");

  const sid = process.env.TWILIO_ACCOUNT_SID;
  const auth = Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString("base64");
  const body = new URLSearchParams({
    To: process.env.OWNER_ALERT_PHONE,
    From: process.env.TWILIO_FROM_NUMBER,
    Body: message
  });
  const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
    method: "POST",
    headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/x-www-form-urlencoded" },
    body
  });
  if (!response.ok) {
    const errorText = await response.text();
    console.error("SMS provider rejected security alert:", response.status, errorText.slice(0, 300));
    return { sent: false, reason: "provider_error" };
  }
  await pool.query(
    "INSERT INTO security_alert_dispatch(alert_type,dedupe_key) VALUES('failed_pin_sms',$1)",
    [dedupeKey]
  );
  return { sent: true };
}
