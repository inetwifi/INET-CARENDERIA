# Server setup (staging only until reviewed)

## Requirements
- Node.js 20+
- PostgreSQL 14+
- HTTPS reverse proxy (Caddy or Nginx) in production

## Install
1. Copy `.env.example` to `.env` on the server only.
2. Set DATABASE_URL, APP_ORIGIN, SESSION_PEPPER, and TOTP_ENCRYPTION_KEY. Never commit `.env`.
3. Install dependencies with `npm ci` after generating and committing a lockfile in a controlled development environment.
4. Run `npm run db:migrate`.
5. Run `npm run owner:create` interactively to create the first Owner. Do not create users through a public signup endpoint.
6. Start with `npm start` behind HTTPS.

## Current implementation status
Implemented in this foundation:
- PostgreSQL connection through server-only environment configuration.
- Argon2id password verification and server-side Owner/Admin/Staff role values.
- Opaque random session cookies; only HMAC-SHA256 token hashes are stored in PostgreSQL.
- HttpOnly, Secure-in-production, SameSite=Strict cookies.
- CSRF token check on logout.
- Login rate limiting, parameterized SQL, security audit events.
- Owner-only API routes for user listing and audit events.
- AES-256-GCM decryption support for MFA TOTP secrets; the encryption key stays in server environment configuration.

Not yet production-complete:
- MFA enrollment/verification setup flow and encrypted TOTP provisioning tool.
- Owner-managed user creation, role changes, password reset, session revocation UI.
- Business data API and migration from the existing localStorage app.
- Automated backup/restore, provider-switch workflow, monitoring and alert delivery.
- Automated security tests, dependency lockfile, deployment pipeline, and independent security review.

Do not expose this API publicly or move real business data until the remaining items are implemented and tested. Do not use the existing static frontend's role selector as authentication. The frontend must be updated to call this API and all business endpoints must enforce role permissions server-side.

## Failed-PIN SMS security alert
- On a failed six-digit second-factor code, the API records the event, request IP, and browser/device User-Agent in the security audit log.
- If Twilio credentials and the verified Owner alert number are configured on the server, it sends an SMS to the Owner containing the attempted account name, IP address, User-Agent summary, and UTC timestamp.
- A 10-minute Owner-wide cooldown prevents repeated failed attempts from causing SMS spam and unexpected charges.
- SMS is disabled by default until the Owner configures a provider account, sender number, and destination number.
- SMS delivery is a best-effort notification, not proof of identity. IP addresses can be shared, masked, or spoofed through proxies/VPNs; User-Agent is self-reported and can be falsified. Do not treat these fields as a verified person's identity or precise location.
- Configure trusted reverse-proxy IP handling carefully. Never trust arbitrary client-supplied X-Forwarded-For headers.
- SMS provider usage may incur fees. Do not enable until the Owner approves the provider and cost.
