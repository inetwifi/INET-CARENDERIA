# INET CARENDERIA — MASTER PROJECT HANDOFF
**Project:** INET CARENDERIA / INET STORE  
**Repository:** https://github.com/inetwifi/INET-CARENDERIA  
**Primary branch:** `main`  
**Live demo:** https://inetwifi.github.io/INET-CARENDERIA/  
**Last handoff update:** 2026-12-21

> This file is the persistent project handoff. Continue from this document and preserve the approved dashboard structure and existing working code. Do not rebuild from scratch or rearrange the approved UI without the owner's approval.

## 1. Current saved state

- GitHub repository `inetwifi/INET-CARENDERIA` uses the `main` branch.
- GitHub Pages is enabled and the latest recorded deployment workflow run completed successfully: https://github.com/inetwifi/INET-CARENDERIA/actions/runs/50798412930
- Main app is `index.html`; PWA files are `manifest.webmanifest` and `sw.js`.
- Customer storefront demo is included: Customer role selector, menu cards, cart quantity controls, order details, and Place Order.
- Demo menu fallback includes **Spicy Chicken — ₱99**. This is sample/demo pricing only, not approved permanent pricing.
- Demo customer orders are marked **Pending / Unpaid**. No payment is collected or automatically marked paid.
- The current customer order demo uses browser-local storage. Orders are not yet shared across phones or synchronized to the central database.
- Deployment success confirms the Pages workflow completed; it does not certify full functional, security, or production testing.

## 2. Approved dashboard structure — preserve

### Admin navigation
1. Dashboard
2. Inventory / Stocks
3. Stock Orders (From Staff)
4. Menu / Paninda (All Staff)
5. POS Sales (All Staff)
6. Sales Reports
7. Staff Management
8. Duty / Schedule
9. Activity Logs (Admin Only)
10. Maintenance
11. Settings

### Staff navigation
- Home
- Inventory
- Orders / Order Stocks
- POS / Cashier
- My Menu
- Sales History

Staff must not see Admin settings, reports, financial totals, other staff private data, or Admin approval controls.

### Dashboard design lock
- INET STORE / INET CARENDERIA branding.
- Admin: dark forest green, cream/off-white background, white cards, dark green text.
- Staff: green/white with purple/orange accents.
- Mobile-first, touch-friendly, readable on cellphone screens.
- Keep the existing dashboard layout and picture/card structure stable. No unapproved redesign.

## 3. Main functional requirements

### Inventory
- Keep raw materials/supplies separate from cooked food/menu items.
- Admin-only inventory view: quantities, unit prices, inventory values, Stock In/Stock Out, and edit controls.
- Staff inventory view: item names, remaining quantities/units, and availability only. Hide prices, inventory values, and Admin stock controls.
- Starter data previously included 10 categories and 18 inventory items; prices and item photos were not yet finalized.
- Each inventory item should eventually support its own photo.

### Staff menu / paninda
- Staff can create and edit their own cooked-food items: photo, name, category, selling price, availability, and description.
- Admin can view all staff menus and edit, disable, or remove items.

### POS / cashier
- Cart, cash received, change calculation; block checkout when cash received is below total.
- Unique transaction ID, permanent sale and line items, timestamp, cashier, status, and receipt.
- Staff sees only their own sales.
- Confirmed sales are locked; Admin corrections/voids require a reason and audit record.
- Prevent duplicate submissions.

### Customer online storefront
- Customer can browse the public menu without an account.
- Checkout collects customer name, cellphone number, and delivery address/pickup note.
- Cart and order submission must validate input.
- Customer order status starts Pending; payment status starts Unpaid.
- Never ask for GCash MPIN, OTP, or bank credentials. Do not mark payment paid until independently verified.
- Public catalog must be read-only. Customers must never access Admin, private database records, or other customers' orders.
- Current GitHub Pages version is a local-browser demo only. Replace local-only order persistence with a validated backend API before real public ordering.

## 4. Staff stock request workflow — approved

- Staff submits requests to an Admin-only Request Records/Inbox, not directly into Main Inventory.
- Admin preview shows staff, date/time, requested items, quantities, units, and notes.
- Admin may revise accepted quantity/unit or remove items, recording a reason when appropriate.
- Admin explicitly transfers selected/all accepted items to Main Inventory.
- Show current Main Inventory quantity before transfer.
- Transfer adds accepted quantity to existing stock; it must not overwrite existing quantity.
- Original request remains immutable. Preserve revised/approved quantities, removals/reasons, transfer metadata, who/when, and permanent audit history.
- Requests, Main Inventory, and POS Sales Records remain separate.
- Do not use the old one-click Approve flow if it bypasses item review and explicit transfer.

## 5. Offline-first and synchronization — approved

- Offline-first + queued sync + Admin-controlled UPDATE.
- Staff cashier sales, cart, calculations, receipts, and stock requests save locally first.
- Use durable local storage (IndexedDB or equivalent), not memory-only state.
- Queue pending changes; retry safely and use idempotency to prevent duplicate records.
- When internet returns, send queued records to the central database.
- Admin has a manual UPDATE action to fetch central sales, stock requests, and other records; avoid constant polling and unnecessary database usage.
- Show staff online/offline and Pending Sync / Synced / Failed status.
- Admin cannot retrieve records that remain unsynced on an offline staff device.
- Existing code has localStorage persistence, an IndexedDB snapshot mirror/outbox, and a service worker shell cache. Full durable offline behavior and API sync are NOT yet proven or completed. The outbox is not connected to a sync API.

## 6. Backend and hosting direction

- Long-term main server: owner's Orange Pi PC/server when hardware is ready.
- Orange Pi should host central products, inventory, orders, sales, security, and local backups.
- Prefer owner-controlled, free/low-cost self-hosting. Do not switch to a paid cloud service or Cloudflare paid plan without explicit approval.
- Public customer storefront must connect through a secure gateway/API; never expose database credentials or direct database access in browser code.
- Admin portal should be private (LAN/VPN or another secured access method), not openly exposed.
- Custom domain/DDNS or a proxy does not by itself guarantee that the origin IP is hidden or that the system is secure.
- Public self-hosting depends on ISP reachability; CGNAT may prevent inbound port forwarding.
- Orange Pi model, RAM, storage, and ISP reachability are not yet confirmed for this project. Do not claim production hosting is deployed.
- Neon currently exists as a database/auth development resource, but do not connect browser code directly to Neon Data API until grants and row-level security (RLS) are verified.

## 7. Existing backend development notes

Neon project:
- Project ID: `young-recipe-52242095`
- Production branch ID: `br-patient-wind-biqofi6h`
- Database: `neondb`
- Region: AWS Singapore; PostgreSQL 18.

Tables previously created:
- `app_users`
- `categories`
- `inventory_items`
- `stock_requests`
- `stock_request_items`
- `menu_items`
- `sales`
- `sale_items`
- `duty_shifts`
- `activity_logs`

Previously seeded: 16 categories and 18 inventory items. No confirmed app user/Admin account was created. Verify actual current schema before applying migrations; do not assume earlier DDL succeeded. Neon Auth was provisioned with email/password sign-up enabled and trusted origins not yet configured. Disable public sign-up before production and securely bootstrap the first Admin. Never request or store passwords/PINs in chat.

Security requirements before production:
- Server-side JWT verification and role authorization.
- Strict CORS origin allowlist.
- Database grants and RLS verified for every protected table.
- Rate limiting, audit logs, safe error handling, and idempotent writes.
- Secrets only in server-side environment variables.
- Admin/Staff permissions enforced on server, not just by hiding frontend controls.
- No production security or penetration test has been completed.

## 8. Current known implementation limitations

- Customer role selector is currently a front-end demo selector, not secure authentication.
- Admin/Staff role separation is not yet production-grade server-enforced authorization.
- Customer orders persist only in the same browser/device.
- No central API sync for customer orders, POS sales, or stock requests is connected.
- Existing IndexedDB outbox is not yet connected to a sync API.
- Service worker currently caches the app shell; full offline asset/data behavior is not verified.
- No Orange Pi production server is deployed.
- No real GCash payment integration is active.
- No production security review has been completed.

## 9. Next development priorities

1. Preserve the current working dashboard and customer storefront. Verify mobile layout and core interactions without changing the approved structure.
2. Implement the stock request Inbox with per-item review and explicit Admin transfer; preserve immutable request/audit history.
3. Complete durable offline storage and queued sync with retry/idempotency; add Admin manual UPDATE and sync status.
4. Implement real server-side authentication and Admin/Staff authorization. Securely bootstrap the first Admin; do not expose secrets in frontend.
5. Build the backend API and central database integration for menu, customer orders, stock requests, inventory, and POS sales.
6. Configure and test database grants/RLS before any browser-facing data access.
7. Confirm Orange Pi hardware and ISP connectivity, then prepare owner-controlled self-host deployment and backups.
8. Test all workflows on cellphone and desktop before calling the system production-ready.

## 10. Resume instruction

When continuing this project, read this file first and continue from the current repository state:
**“CONTINUE INET CARENDERIA MASTER PROJECT FROM MASTER-PROJECT-HANDOFF.md. Preserve the approved dashboard structure and all existing working features. Do not restart from zero.”**


## 11. Account security, recovery, and business-data separation — OWNER APPROVED

### Initial Owner/Admin bootstrap
- Initial installation may present the bootstrap username `admin` and temporary password `admin` only in a controlled first-run setup.
- Force the Owner to replace the temporary password before normal use. Never leave the default credentials active on a public/production deployment.
- The Owner account uses the verified Owner email: `inetwifisantillan@gmail.com`. Do not create or activate the account until the secure bootstrap flow is implemented and the address is confirmed (confirmed in conversation).
- Admin PIN is a separate second security factor from the account password. Owner/Admin sets or resets the PIN through a secure recovery/verification flow. Staff do not use the Admin PIN.

### Staff accounts
- Each Staff member has an individual username and password; Staff can set/change their own credentials through an authorized account setup/edit flow.
- Owner/Admin can manage Staff accounts, edit usernames, reset Staff passwords without knowing the old password, disable/reactivate accounts, and review account activity.
- Staff password reset should issue a one-time recovery link/code or an Admin-authorized temporary password, then require the Staff member to set a new password at next sign-in.
- Never display or email an existing plaintext password. Record username changes, resets, and account status changes in the audit log.

### Owner/Admin Forgot Password and PIN recovery
- Owner and authorized Admin accounts have a Forgot Password recovery flow with two methods: (1) registered, verified email, or (2) registered, verified cellphone number.
- Recovery sends a short-lived, single-use verification code (OTP) to the selected registered method. Enforce rate limits, expiry, attempt limits, and audit logging.
- After successful verification, allow setting a new password; PIN recovery/reset is a separate protected action and must not silently reset the password or business data.
- The Owner email currently confirmed for the account is `inetwifisantillan@gmail.com`. The Owner cellphone number has not yet been supplied/verified; do not invent one.
- Never email or reveal the old password. OTP verifies account ownership; it is not the password itself.
- Do not promise recovery of files or records through an OTP. Account recovery restores access; data restoration is handled by independent backups.

### Strict separation: Account Security is NOT Business Data
- Username edits, password resets, PIN resets, account recovery, and staff account changes must modify authentication/account records only.
- These actions must never delete, clear, overwrite, reset, or recreate products, product photos, inventory, stock movements, stock requests, POS sales, income, expenses, capital, orders, reports, or audit history.
- Keep authentication credentials and business records in separate tables/services with independent authorization and lifecycle operations.
- No "Reset Business Data" or destructive data action may be part of Forgot Password or PIN recovery.
- Business data must persist across account credential changes. Any data restore is a separate Owner-only maintenance workflow, protected by backup verification, preview, and explicit confirmation.

### Backup and restore requirements
- Back up the database and uploaded product/file assets independently of account credentials.
- Maintain dated backup history and verify restore integrity.
- Provide a separate Owner-only restore workflow. Restore must never run automatically during account recovery.
- Backups should include products, inventory, stock movements, orders, sales/line items, income/expenses/capital records, staff operational records, and required uploaded assets, subject to a documented retention policy.
- Test backup and restore before production. Do not claim backups are active until implemented and verified.

### Implementation status
- These are approved requirements saved in the master handoff; they are NOT yet implemented or production-tested.
- Neon Auth currently has email/password enabled; the frontend login, Admin PIN challenge, verified email/SMS OTP delivery, server-side recovery endpoints, role checks, and independent backup/restore process still need implementation.
- Do not configure or send paid SMS without explicit Owner approval and a selected provider. Do not expose recovery codes, credentials, or secrets in frontend code.


## 12. Authentication implementation continuation (2026-12-21)
- Created `AUTH-RECOVERY-IMPLEMENTATION.md` as the detailed implementation blueprint. It records the current app/auth/database findings, safe implementation sequence, data-separation invariant, and production acceptance tests.
- Verified current `index.html` still exposes a client-side Admin/Staff/Customer role selector. This is demo-only and is NOT authentication or authorization.
- Verified Neon Auth currently has email/password enabled, public sign-up enabled, email verification not required, no trusted origins configured, and the shared development sender. No SMS provider is configured.
- Verified `public.app_users` currently has no rows; current role constraint permits only `admin` and `staff`; schema does not yet include username, verified phone, PIN hash, or Neon Auth subject mapping.
- Therefore, do not claim login/recovery is implemented. Do not create a user, disable sign-up, or lock down trusted origins until a controlled Owner bootstrap and real backend session/role verification are ready.
- Next safe work: implement a trusted backend/API for session verification and role checks, design/test schema migration on a temporary branch, then integrate the static frontend. GitHub Pages alone cannot securely host backend secrets or enforce roles.
- Blueprint: https://github.com/inetwifi/INET-CARENDERIA/blob/main/AUTH-RECOVERY-IMPLEMENTATION.md


## 13. END-OF-SESSION RESUME CHECKPOINT — 2026-12-21 (READ THIS FIRST TOMORROW)

### Exact stopping point
The latest work ended after documenting and verifying the authentication/recovery implementation plan. No production login, PIN, OTP, SMS, server-side role enforcement, or backup/restore was deployed. Do not restart the project or claim those features are finished.

### Latest verified GitHub state
- Repository: `inetwifi/INET-CARENDERIA`
- Branch: `main`
- Latest handoff commit: `fd99600ea0810668d2e4e36cd331edce26ef4af8`
- Latest handoff file blob SHA: `ecb8d7602d62271a6e858c0f32ac443abfe2085f`
- Authentication blueprint commit: `65b8d4a469b6a2680cb661ac1365fa47d824bf05`
- Authentication blueprint file: `AUTH-RECOVERY-IMPLEMENTATION.md`
- Main app file last inspected: `index.html`, blob SHA at inspection `ed1225fee1eccab6479f9d3444cda973f9c9ec47`
- Latest handoff and blueprint were fetched again after commit and their new sections verified.

### Verified current technical findings
- Existing GitHub Pages app still uses a client-side Admin/Staff/Customer role dropdown. It is demo-only, not authentication.
- Neon project: `young-recipe-52242095`; branch: `br-patient-wind-biqofi6h`; database: `neondb`.
- Neon Auth email/password is enabled, but public sign-up is currently enabled, email verification is not required, trusted origins are empty, and sender is the shared development sender `auth@mail.myneon.app`.
- `public.app_users` has no rows. Current schema has `id,email,display_name,role,active,created_at,updated_at`; role constraint only allows `admin` and `staff`. It does not yet map Neon Auth user IDs or store username/verified phone/PIN hash.
- No verified SMS provider is configured. Do not send SMS or incur a fee without explicit Owner approval.
- Owner email confirmed: `inetwifisantillan@gmail.com`. Owner phone number is not yet supplied/verified.
- Do not create Owner account, disable public sign-up, or configure production trusted origins until the secure bootstrap and backend session/role verification path is ready.

### Hosting architecture decision to carry forward
The user previously accepted this direction: **private GitHub repository + Render application server + separate PostgreSQL database**. Keep the existing site available during migration. The next concrete infrastructure step is to connect/inspect the existing `inetwifi/INET-CARENDERIA` repository in Render, determine whether a service already exists, then prepare the backend/API deployment and database integration. Do not retire GitHub Pages or switch live traffic until the Render app, authentication, permissions, and data migration are verified. Do not assume a Render service has already been created just because the architecture was selected. Do not return to Floot.

### Exact next action
1. Read this checkpoint and `AUTH-RECOVERY-IMPLEMENTATION.md`.
2. Inspect the current GitHub repository and Render account/service state. Do not rebuild the UI.
3. Connect the private repo to Render and identify the correct app-server setup for the existing single-file frontend plus a secure backend/API. Keep secrets in Render environment variables only.
4. Plan and test database/auth schema changes safely before applying them. Preserve all existing business data and the approved dashboard layout.
5. Implement server-side session verification and role enforcement before connecting Admin/Staff screens to live data.
6. Only after secure Owner bootstrap is ready, configure email recovery and then an approved SMS provider. Build separate backup/restore and prove credential reset never changes business records.

### One-paste instruction for tomorrow
`CONTINUE INET CARENDERIA FROM THE END-OF-SESSION RESUME CHECKPOINT IN MASTER-PROJECT-HANDOFF.md. First inspect the latest GitHub main branch and Render service state. The selected hosting direction is private GitHub repo + Render app server + separate PostgreSQL. Do not use Floot, do not restart from zero, do not redesign the approved dashboard, and do not claim authentication/recovery is implemented. The latest completed work is the verified AUTH-RECOVERY-IMPLEMENTATION.md blueprint. Continue by inspecting/connecting the repo to Render, then build the secure backend and server-enforced Owner/Admin/Staff authentication. Preserve all products, inventory, sales, income, expenses, orders, photos, and history; credential/PIN resets must never alter business data.`

## 13. Master cleanup and V3 review checkpoint (2026-12-30)

**Review branch:** `cleanup/master-conflict-audit`  
**Production/live branch:** `main` (unchanged; do not assume this review branch is deployed)

The review branch carries the existing V3 work from `work/pos-v3-program` plus the following cleanup corrections:
- Corrected the Owner password-reset six-digit OTP validator in `admin-auth-client.js`.
- Regenerated and verified `admin-auth-client.bundle.js` from the corrected source.
- Fixed the inline-script extraction expression in the authentication syntax workflow.
- Enabled the V3 API and authentication checks to run on the cleanup review branch.
- Retained the V3 additive PostgreSQL migration and backend API foundation.
- Removed the obsolete `neon-function/` legacy implementation from the V3 candidate branch; the active Neon function source remains under `neon/functions/api/`.

**Checks completed successfully on the review branch:**
- Node syntax checks for backend and auth client files.
- Inline JavaScript extraction and syntax checks from `index.html`.
- Neon Function syntax and regenerated bundle build.
- Anonymous API smoke checks: health, Admin staff route, `/auth/me`, and Owner bootstrap.
- Clean PostgreSQL baseline + Staff Auth migration + POS V3 additive migration, including a second run of the additive migration to check retry safety.

Workflow runs:
- Authentication/bundle checks: https://github.com/inetwifi/INET-CARENDERIA/actions/runs/52699683030
- V3 API and migration checks: https://github.com/inetwifi/INET-CARENDERIA/actions/runs/52699682977

**Do not mistake these checks for production readiness.** The PostgreSQL migration test used a disposable CI database, not the live Neon database. The Render service deployment and environment variables have not been verified by this checkpoint. The review branch has not been merged into `main` and the GitHub Pages live site has not been switched.

**Known work still required before production:**
- Owner/Admin separate PIN challenge is not yet implemented in the current Owner login flow.
- Finish and integrate remaining Staff stock-request, Staff menu, inventory/request review-transfer, and sync API workflows.
- Connect the existing frontend business screens to the secured API without exposing database credentials.
- Complete server-side role authorization for every protected business operation and test cross-role access.
- Verify Neon grants/RLS, backup and restore on a separate target, and real device workflows.
- Inspect Render service settings and deploy only after the Owner approves the target and cutover.

No business records or production database rows were deleted or reset during this cleanup.


## 14. Owner PIN recovery follow-up (2026-12-30)
The earlier Section 13 checklist is historical; the Owner/Admin PIN gate and separate Owner PIN recovery have since been implemented on `cleanup/master-conflict-audit` only. Read the latest `AUTH-RECOVERY-IMPLEMENTATION.md` for the exact code and environment requirements.

Candidate changes now include:
- Additive migrations `20261230_admin_pin_security.sql` and `20261230_admin_pin_recovery.sql`.
- Server-side Owner/Admin PIN enrollment, challenge, verification, session validation, logout/revocation, and email-OTP-based PIN recovery.
- A separate Forgot PIN panel in the existing Admin login UI; approved dashboard styling and business records were not intentionally changed.
- PIN recovery rotates the PIN credential, revokes all prior PIN sessions, consumes a five-minute recovery token, and appends a security audit event. It does not reset or delete business data.
- Candidate tests and CI checks passed: authentication/bundle run `52716401289` and V3 API/migration run `52716118060`.

**Still not production-ready:** Do not deploy or apply migrations to production yet. The Render service has not been verified in this step; `PIN_RECOVERY_PEPPER` must be securely configured in the backend environment; and real Owner email delivery plus end-to-end OTP recovery still need a controlled test. Production Neon Auth settings, production database, `main`, and the live Pages site were not changed.
