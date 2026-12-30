# INET CARENDERIA — Authentication & Recovery Implementation Blueprint

Status: approved design / implementation pending. This document is deliberately not a claim that authentication is already live.

## Existing-state findings (checked 2026-12-21)
- The current GitHub Pages app is a single-file static app (`index.html`) and currently exposes a header role selector with Admin, Staff, and Customer.
- The role selector is a demo convenience, not authentication. The `go()` and `applyRoleView()` UI logic are client-side only.
- Neon Auth is provisioned on project `young-recipe-52242095`, branch `br-patient-wind-biqofi6h`, database `neondb`.
- Neon Auth email/password is enabled, but public sign-up is currently enabled; email verification is not required; no trusted origins are configured; configured email sender is Neon shared sender `auth@mail.myneon.app`.
- The `public.app_users` table has columns `id,email,display_name,role,active,created_at,updated_at`; its role check currently permits only `admin` and `staff`. It has no username, phone, PIN hash, or auth-user mapping column.
- The inspected `public.app_users` table currently has no rows. Do not assume an Owner/Admin account exists.
- There is no verified SMS provider configured. Do not send SMS or incur a fee without explicit approval.

## Required architecture
1. Remove the role selector as an authorization mechanism. The public customer storefront can remain accessible without login, but Admin and Staff pages must be gated by a real authenticated session.
2. Use Neon Auth for identity/password sessions. Add a trusted server/API layer that verifies Neon Auth session/JWT server-side and maps the authenticated subject to an active `app_users` record and role. GitHub Pages HTML must never hold database credentials or privileged secrets.
3. Enforce role checks on every protected API route and database operation. UI hiding is supplementary only.
4. Keep account identity/security records separate from all business tables. Password/PIN recovery must never issue deletes, truncates, resets, or replacements against business tables.
5. Treat Owner as a distinct top-level authority in application authorization, even if the current database role check only permits admin/staff. Design a reviewed migration before changing this schema; do not silently coerce Owner into a Staff/Admin role.
6. Bootstrap the first Owner in a controlled one-time setup. The temporary `admin/admin` credential may only be used in a local/private first-run bootstrap; require immediate password replacement and never ship it as an active public credential. The confirmed Owner email is `inetwifisantillan@gmail.com`. Do not create an account until a secure bootstrap flow exists.
7. Owner/Admin accounts require a separate Admin PIN challenge after password authentication. Store only a strong server-side hash of the PIN; never store or log the PIN in plaintext. Staff do not use this Admin PIN.
8. Staff have individual usernames/passwords. Owner/Admin can change Staff usernames, issue a one-time reset flow, disable/reactivate accounts, and audit changes. Staff must set a new password after an Admin reset. Existing passwords are never readable by Admin.
9. Owner/Admin Forgot Password offers two verified channels: registered email or registered cellphone. OTP must be random, short-lived, single-use, rate-limited, attempt-limited, and stored hashed. SMS delivery requires a selected provider and Owner approval. Email delivery must be configured and tested; a shared development sender is not a production readiness signal.
10. PIN reset is a separate protected recovery action. Recovery must revoke or rotate relevant sessions where appropriate, and record an audit event without changing business data.

## Data separation invariant
Credential changes may update only authentication identity, recovery, session, and account-security records. They must not alter:
- categories, inventory_items, menu_items;
- stock_requests, stock_request_items;
- sales, sale_items;
- duty_shifts, activity_logs (except append-only security audit entries);
- customer orders and uploaded product assets.

No Forgot Password or Forgot PIN route may invoke a business-data reset or restore. Business backup/restore is a separate Owner-only maintenance workflow.

## Implementation sequence
### Phase A — safe foundation
- Confirm hosting for a trusted backend/API. GitHub Pages alone cannot securely host secrets or verify sessions.
- Disable public sign-up only after the controlled Owner bootstrap/invitation path is ready; do not lock out the first Owner.
- Configure exact trusted origins after final app URL is selected.
- Review Neon Auth email provider and test delivery before enabling production recovery.
- Design migrations on a temporary branch; inspect and test before applying. Extend app identity schema for auth subject mapping, normalized username, verified phone metadata, Owner role/permissions, and security audit events. Avoid changing business table data.

### Phase B — authentication and role authorization
- Implement server-side session verification and account lookup.
- Add login/logout/session expiry and rate limiting.
- Gate Admin, Staff, and Customer routes by server-issued role claims.
- Remove the front-end role selector from privileged views.
- First-run Owner bootstrap, forced password change, separate PIN enrollment.

### Phase C — recovery
- Email OTP and SMS OTP adapters behind a server interface.
- One-time hashed OTP, expiry, cooldown, brute-force controls, audit events.
- Owner/Admin password reset and separate PIN reset.
- Admin staff username/password reset flow; force Staff password change next login.

### Phase D — data protection
- Back up database and uploaded files independently.
- Verify restore to a separate test target before enabling restore UI.
- Owner-only restore with backup preview, timestamp, integrity check, and explicit confirmation.
- Confirm account recovery does not change business record counts or content.

## Acceptance tests before production
- Anonymous visitor can browse public menu but cannot open Admin/Staff data or APIs.
- Staff cannot read another Staff member's private sales or any Admin-only data, even by direct API call.
- Admin cannot read an existing plaintext password.
- Email OTP and SMS OTP only go to previously verified channels; invalid, expired, replayed, or over-attempt OTP is rejected.
- Admin PIN is separate from account password; invalid PIN never grants Admin access.
- Resetting Owner/Admin username, password, or PIN leaves product, inventory, sales, income, expenses, orders, photos, and audit-history business records unchanged.
- Staff reset requires new password at next sign-in and leaves all business data unchanged.
- Backups can be restored to a separate test database and asset store.
- No public production launch until all tests pass.

## Current implementation status
No production login, PIN challenge, OTP delivery, SMS provider, server-side authorization API, or tested backup/restore has been implemented by this blueprint. The existing static app remains a demo until these components are built and verified.


## 2026-12-30 development checkpoint — Owner/Admin PIN gate
- Added additive migration `database/migrations/20261230_admin_pin_security.sql` for separate PIN credentials, short-lived challenges, verified PIN sessions, and append-only security events. It does not alter business tables.
- Added `backend/admin-pin-router.mjs`: six-digit PIN enrollment, five-minute one-use challenge, scrypt PIN hash, failed-attempt counter, 15-minute lockout after five failures, eight-hour PIN session, and session revocation.
- Updated `backend/server.mjs`: Admin and Owner protected API middleware now requires a valid `X-Admin-PIN-Session` in addition to the verified Neon Auth identity.
- Updated `admin-auth-client.js`: after email/password sign-in, first-time users are prompted to enroll a PIN; returning users must pass a PIN challenge before the Admin portal opens. The PIN session is held in memory and sent to protected API requests.
- PIN reset/recovery is intentionally not implemented in this phase. Existing PIN cannot be replaced through enrollment; it requires a separate verified recovery design.
- The new migration is wired into the disposable PostgreSQL CI migration test and runs twice for retry-safety.
- This is development-branch work only. It is not proof of production deployment or live Neon migration. Test the browser flow and Render API deployment separately before any cutover.


## 2026-12-30 follow-up — Owner PIN recovery implementation (candidate branch only)
- Added `database/migrations/20261230_admin_pin_recovery.sql`, an additive security-only table for one-time recovery tokens and OTP digests. No business tables are touched.
- Added `backend/admin-pin-recovery-router.mjs` with separate email-code verification and PIN-reset endpoints. The backend verifies the `forget-password` OTP through the official `@neon/auth` SDK method, then issues a random five-minute recovery token. The OTP digest is HMAC-protected with a server secret and has a per-Owner uniqueness constraint to prevent replay.
- PIN reset is transactional: lock the Owner and recovery-token rows, update only the existing PIN credential, clear PIN lockout counters, revoke all existing PIN sessions, consume the recovery token, and append a `pin_reset` security event.
- Added a separate “Forgot PIN?” panel to `index.html` and wired it in `admin-auth-client.js`. It does not reuse the password-reset completion handler. Successful PIN recovery signs out the current auth session and requires a fresh login.
- Added backend tests for invalid OTP rejection, digest-only storage, and atomic token consumption/session revocation.
- Added the recovery migration to the disposable PostgreSQL migration test and added router syntax/wiring checks.
- Required backend environment variable: `PIN_RECOVERY_PEPPER`, a randomly generated secret of at least 32 characters. `NEON_AUTH_ORIGIN` is optional and defaults to `https://inetwifi.github.io` for the server-side Neon Auth SDK request Origin.
- Candidate CI run `52716401289` completed successfully, including syntax checks, browser bundle build, and the backend test suite. API/migration check run `52716118060` completed successfully on the recovery migration and backend wiring.
- The production Neon configuration and live Render deployment were not changed. The recovery endpoints have not been exercised against a real Owner email/OTP in production. Configure the new secret and apply the migration only through the approved deployment process after review.
