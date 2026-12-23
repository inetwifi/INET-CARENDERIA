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


## Staff Shopping Order / Purchase API (feature branch)
The additive router is in `backend/staff-purchase-router.mjs` and exports `createStaffPurchaseRouter({ pool, requireAdmin })`. Mount it only in the CARENDERIA server after JSON parsing, HTTPS/origin controls, and the trusted Owner/Admin middleware are configured:

```js
import { createStaffPurchaseRouter } from "./staff-purchase-router.mjs";
app.use("/api", createStaffPurchaseRouter({ pool, requireAdmin }));
```

The router imports the existing `requireStaffSession(pool)` middleware. Staff routes derive identity from the authenticated Staff token; Admin routes use the injected server-side `requireAdmin`. No browser role value is accepted as authorization.

Routes added: GET `/staff/master-items`; POST/GET `/staff/purchase-orders`; GET `/admin/purchase-orders` and `/admin/purchase-orders/:orderId`; POST accept/reject; POST purchase draft; POST `/admin/purchases/:purchaseId/receive`; GET purchase audit. Submission uses a per-staff idempotency key. Acceptance only changes order status. Receipt uses one PostgreSQL transaction with row locks for purchase rows, inventory increments, movement rows, and audit entries. Existing inventory quantity is incremented, not overwritten. New inventory items are inserted only after positive actual receipt and explicit Admin selection. Purchase-only records do not touch inventory.

**Not deployed:** this repository currently has no identified CARENDERIA Node server entry point or confirmed Render service. Do not assume these routes are active. The migration must first be applied and tested on a disposable Neon test branch. The receipt router deliberately does not post to an official Expenses table because the current shared schema does not define one. A trusted Admin middleware implementation and server mount are still required.


## Render API server entry point
A Render-ready Express entry point now exists at `backend/server.mjs`. It mounts the authentication and Staff Purchase Order routers at the root paths used by the current frontend (`/auth/me`, `/staff/*`, and `/admin/*`). Start it with `npm start` from the `backend` directory. Required environment variables: `DATABASE_URL` (the dedicated CARENDERIA PostgreSQL branch, never the INET STORE POS database), `NEON_AUTH_BASE_URL`, `NEON_AUTH_JWKS_URL`, and `ALLOWED_ORIGIN` (normally `https://inetwifi.github.io`). Optional: `PG_POOL_MAX`. The server verifies Neon Auth JWTs and resolves Admin/Owner roles from `public.app_users` plus verified Neon Auth email state; Staff routes use the hashed Staff session token.

Do not create or deploy a Render resource until the Owner reviews the free-plan limitations and confirms the dedicated database target. The currently visible Render Postgres resource is named `inet-store-pos-v2-db` and is reserved for INET STORE POS; it must not be reused. No CARENDERIA Render service or CARENDERIA Render Postgres database was found during the read-only resource inspection. The Neon project `inetwifi` and its separate `inet-carenderia-auth-test` branch are available for development validation.
