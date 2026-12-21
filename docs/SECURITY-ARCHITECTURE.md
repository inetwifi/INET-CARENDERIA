# INET CARENDERIA — Security-First Backend Foundation

Status: architecture baseline; not a claim that production security is already deployed.

## Critical finding
The current application is a static single-page HTML app. Browser-side role selectors, hidden elements, localStorage, and JavaScript checks are not authentication or authorization. Anyone who can load the page can inspect and modify browser code and local data. Do not store real customer, sales, staff, password, API-key, or database-connection data in localStorage or frontend source.

## Non-negotiable architecture
- Keep the existing live site unchanged until a replacement backend has passed testing.
- Keep source code in the private GitHub repository. Private repository access does not hide frontend code delivered to browsers.
- Use a server-side API and PostgreSQL. The browser must never connect directly to PostgreSQL.
- All authorization is enforced by the backend on every request; hiding buttons is only presentation.
- No secrets, connection strings, encryption keys, service-role keys, or admin passwords in HTML, JavaScript, Git history, browser storage, or logs.
- Database provider switching must be a server-side owner-only operation with a verified backup, schema migration, connection test, and rollback plan.

## Identity and access
- Owner role: explicitly provisioned, never self-selected from a dropdown. Owner-only security settings, database configuration, user/role management, backup/restore, and provider migration.
- Admin role: operational administration only; cannot read secrets or change infrastructure/security settings unless explicitly granted.
- Staff role: cashier/POS and permitted inventory views only. Staff inventory response contains item name, remaining quantity/unit, and availability; never return cost, selling price, inventory value, or stock-control operations unless explicitly allowed by policy.
- Customer role: customer portal endpoints only.
- Deny by default. Validate role and resource ownership on every API endpoint.
- Use secure password hashing (Argon2id), MFA for Owner, secure session cookies (HttpOnly, Secure, SameSite), session rotation, expiry, revocation, login throttling, and generic authentication errors.
- Never implement authentication using a client-side role dropdown or a hardcoded shared password.

## Application and API protections
- HTTPS/TLS for all public traffic.
- Server-side input validation with allowlists and length limits; parameterized SQL only.
- CSRF protection for cookie-authenticated state-changing requests.
- Contextual output encoding and a restrictive Content Security Policy; avoid unsafe inline script where feasible.
- Security headers: HSTS (only after HTTPS is confirmed), frame-ancestors, nosniff, Referrer-Policy, and a restrictive Permissions-Policy.
- Rate limits for login, password reset, sensitive actions, and public APIs.
- CORS allowlist; no wildcard credentialed CORS.
- Dependency pinning and automated vulnerability/dependency checks.
- No detailed stack traces or secrets in client errors or application logs.
- Audit log owner/admin security actions, role changes, failed logins, exports, restores, and database provider changes. Protect logs from tampering.

## Data protection
- TLS in transit. At-rest encryption using the database/storage provider's supported encryption; additionally encrypt sensitive fields only where there is a clear key-management plan.
- Store secrets in deployment environment/secret manager, never in repository files.
- Separate development, staging, and production credentials and databases.
- Automated encrypted backups, retention policy, and periodic restore tests. Keep at least one backup outside the primary database provider.
- Backups must not be emailed to OpenAI or ChatGPT. Use only an owner-authorized destination.
- Never log passwords, session tokens, database URLs, API keys, or full payment details.

## Database portability
- PostgreSQL schema migrations tracked in source control.
- Use standard PostgreSQL features and a documented export/import process.
- Owner-only server-side provider switch: validate URL format, test connection, verify target schema, take and verify backup, migrate, health-check, then switch. Keep rollback available.
- Never accept a database URL from a browser request and use it without strict server-side owner authorization and validation.
- Do not expose the active connection string back to the frontend after saving.

## Release gates before production
1. Backend deployed with secrets configured outside GitHub source.
2. Owner account provisioned securely; MFA enabled.
3. Staff/Admin/Customer authorization tests pass, including direct API requests bypassing the UI.
4. Staff API responses contain no price or inventory valuation fields.
5. SQL injection, XSS, CSRF, session, rate-limit, and access-control tests pass.
6. HTTPS and security headers verified.
7. Backup and restore test passes.
8. Database migration and rollback test passes.
9. No production data is moved until owner approves the cutover.

## Important limitation
Encryption and layered controls reduce risk but cannot guarantee that a system is impossible to hack. Security must be tested, monitored, patched, and backed up continuously.
