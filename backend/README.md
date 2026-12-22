# INET CARENDERIA Staff Authentication API foundation

This is a backend module, not a production deployment.

## Implemented flow
- Owner/Admin registers a Staff member using the registered name.
- The registered name is the username; the normalized name must match the database record.
- Unregistered or inactive names cannot activate or log in.
- Admin receives a one-time setup code to hand privately to Staff. This is necessary because a name alone is not proof of identity; without it, anyone who knows the name could claim the account.
- Staff alone creates a password (minimum 10 characters) and six-digit PIN.
- Normal login is password first, then PIN. A wrong PIN invalidates the challenge and requires a fresh username/password login.
- Owner/Admin can approve a credential reset but cannot read or choose the replacement credentials. Staff enters a one-time reset code and creates the new password/PIN.
- Passwords and PINs are stored as salted scrypt hashes. Plaintext credentials are never returned.
- Reset revokes active sessions and touches no business tables.

## Required integration
1. Review and test the SQL migration on a separate Neon test branch first. Do not apply blindly to production.
2. Install dependencies from this folder's package.json.
3. Mount createStaffAuthRouter({ pool, requireAdmin }) under /api. requireAdmin MUST validate a trusted server-side Owner/Admin session and set req.auth.userId. Never trust a browser role selector.
4. Protect Staff-only business API routes with requireStaffSession(pool).
5. Serve the app/API over HTTPS from a real server. GitHub Pages is static hosting and cannot run this Node API. Neon is the database, not a Node server runtime.
6. Do not expose privileged Neon credentials in browser JavaScript.
7. Add persistent rate limiting, security headers, origin/CSRF protection, monitoring, and automated tests before production.
8. Keep the existing demo role selector isolated until every protected business API route is server-authorized. This module alone does not secure the current Pages app.

## Routes
- POST /admin/staff (Admin middleware): { registeredName } -> staff record + one-time setup code.
- POST /staff/activate: { username, setupCode, password, pin }.
- POST /staff/login/password: { username, password } -> short-lived PIN challenge.
- POST /staff/login/pin: { challengeToken, pin } -> authenticated Staff session.
- POST /admin/staff/:staffId/reset (Admin middleware): approves reset and returns one-time reset code.
- POST /staff/reset-credentials: { username, resetCode, password, pin }.
- POST /staff/logout with Bearer session token.

JSON body parsing must be enabled before mounting this router. Use a generic error handler that does not expose SQL details.
