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
