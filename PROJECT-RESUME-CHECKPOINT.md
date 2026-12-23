# INET CARENDERIA V22 — Project Resume Checkpoint
Updated: 2026-12-23
Repository: https://github.com/inetwifi/INET-CARENDERIA
Working branch: feature/staff-purchase-order-workflow
Base branch: care-v22-execution

## Latest saved state
- Branch created from care-v22-execution; existing main/live Pages was not modified.
- Added STAFF-PURCHASE-WORKFLOW-DESIGN.md.
- Added database/migrations/20261223_staff_purchase_workflow.sql.
- These files define the Staff Shopping Orders → Admin Accept/Reject → Purchase Recording → optional Master Inventory receiving workflow.
- The migration is additive and must be tested on a separate database branch before production. It requires public.staff_accounts and public.inventory_items.
- No database migration has been run. No UI, API, Render service, or production data has been changed by this feature branch yet.

## Auto-save / recovery policy
- GitHub commits are the durable source-code/design/script checkpoints.
- Make a commit after each completed implementation phase, not only at the end of a long session.
- The feature branch must remain separate from main until tests and Owner review pass.
- The workflow feature-checkpoint-backup.yml is intended to create a ZIP artifact on each push to this branch. GitHub Actions artifact retention is 90 days; Git commit history remains the long-term source history.
- App-side draft auto-save is a separate requirement: IndexedDB drafts/outbox, stable idempotency keys, server acknowledgement, and restore-on-reload. This is not implemented yet.
- Unsynced local data on a lost/cleared phone cannot be guaranteed recoverable. Server backup is required for durable multi-device data.

## Files changed
1. STAFF-PURCHASE-WORKFLOW-DESIGN.md — screen-by-screen layout, status flow, API contract, acceptance tests, autosave and recovery design.
2. database/migrations/20261223_staff_purchase_workflow.sql — additive tables and variant field for order/purchase/receiving/audit records.

## Tests performed
- Repository and master handoff inspected.
- care-v22-execution branch and existing backend/schema files inspected.
- Migration has not been executed against PostgreSQL; no claim of SQL runtime validation.
- No frontend/API integration or end-to-end test has been run.

## Exact next steps
1. Review the existing database migration state and confirm staff_accounts is present on a separate test database branch.
2. Inspect the current inventory and expense schema before adding any integration that posts purchase expenses.
3. Test the new SQL migration on a disposable/test branch and verify rollback/re-run behavior.
4. Implement server-protected API endpoints for Staff orders and Admin review.
5. Implement the mobile Staff Portal order screen using existing V22 styles.
6. Implement Admin Pending Orders and separate Purchase Recording.
7. Implement atomic receiving + optional inventory update + movement/audit transaction.
8. Implement IndexedDB autosave/outbox and retry/idempotency.
9. Add tests; only then request Owner approval to merge/deploy.

## Non-negotiable
Do not use Floot. Do not restart from zero. Do not redesign the approved dashboard. Do not change live main or live Pages while this feature is incomplete. Do not delete/overwrite existing products, inventory, sales, expenses, customer orders, photos, or transaction history. No paid plan/service without explicit Owner approval.


## 2026-12-23 — Staff Purchase Order UI phase (local-first prototype)
- Added `staff-purchase-workflow.js` as an isolated module loaded by the existing `index.html`; existing dashboard, customer storefront, POS, and legacy stock-request code were not intentionally redesigned.
- Staff UI: select existing Master List items with read-only price and editable quantity; request a new item using name, quantity, and unit only; merge same existing item/variant and same new item/unit lines; submit to Admin review.
- Admin UI: review orders; Accept changes status only; Reject requires a reason; accepted orders move to a separate actual-purchase/receipt form.
- Receipt form records actual received quantity and actual unit purchase price, then explicitly chooses add to existing item, create new item after receipt (new-item requests only), or purchase-record-only. Existing quantity increments; it is not overwritten.
- Purchase evidence and audit entries are stored under a separate localStorage key. On confirmation, the app's existing local inventory snapshot is updated only for received lines selected for inventory. No expense module posting is implemented yet.
- Updated `sw.js` cache version and shell list to include the new module. Updated checkpoint workflow to run `node --check staff-purchase-workflow.js` before packaging.
- IMPORTANT LIMITATION: this is a same-device/local-first UI prototype, not secure multi-device workflow. It does not yet use server-authenticated API routes, IndexedDB outbox, PostgreSQL transactions, branch sync, official Expenses posting, or durable server audit. The existing public Pages build is unchanged because all changes remain on this feature branch.

## Latest feature implementation status
- Added/updated: `staff-purchase-workflow.js`, `index.html`, `sw.js`, `.github/workflows/feature-checkpoint-backup.yml`.
- Not run: SQL migration, API integration, two-device sync, browser end-to-end tests, purchase expense integration, or production deployment.
- Next: verify GitHub Actions syntax-check + backup artifact; then inspect the existing backend router/auth middleware and build secure API/database integration on this feature branch. Do not run migration on production.

- Validation result: GitHub Actions run `51348038828` completed successfully; `node --check staff-purchase-workflow.js` passed, ZIP packaging passed, and artifact `INET-CARENDERIA-STAFF-PURCHASE-CHECKPOINT` was uploaded (not expired at check time).

- Backend API phase: added `backend/staff-purchase-router.mjs` with server middleware-protected Staff/Admin routes, per-staff idempotent submission, status-only acceptance, reason-required rejection, purchase draft, partial receipt, optional inventory receipt actions, movement records, and append-only audit entries. Partial receipts for newly created items reuse the created item instead of creating duplicates.
- Updated `backend/README.md` with mount contract and deployment limitations. CI now checks syntax for the new Staff UI module, Staff auth router, and purchase API router.
- Validation result: GitHub Actions run `51348385364` completed successfully; all three `node --check` steps, ZIP packaging, and artifact upload passed. This validates JavaScript syntax only, not SQL runtime behavior or API integration.
- Remaining blockers: no confirmed CARENDERIA Node server entry point, no trusted Admin middleware implementation in this repository, no confirmed Render app host, and no disposable Neon test branch yet. Router is not mounted or live. Do not run the migration on production.


## Neon test-branch migration validation — 2026-12-23
- Inspected Neon project `inetwifi` and confirmed existing branch `inet-carenderia-auth-test` (`br-soft-river-binz8emm`) is separate from `production` (`br-patient-wind-biqofi6h`).
- Confirmed the test branch already had `public.staff_accounts` and `public.inventory_items`; inspected both schemas before applying the new additive purchase workflow schema.
- Applied the purchase workflow DDL only to `inet-carenderia-auth-test`: added `inventory_items.variant_label`; created `staff_purchase_orders`, `staff_purchase_order_items`, `staff_purchases`, `staff_purchase_items`, `inventory_movements`, and `purchase_workflow_audit`; created supporting indexes.
- Verified all six tables and required columns/indexes exist on the test branch. Executed the five principal SELECT/join/aggregate query shapes used by the API against the test branch; all parsed/executed successfully.
- Verified production branch remains unchanged: no `staff_purchase_orders` table and no `inventory_items.variant_label` column on production.
- No production migration, production row update, Render deployment, or expense posting was performed. Full API transaction tests with test identities and actual receipt events remain outstanding.


## Render API preparation — 2026-12-23
- Added `backend/server.mjs`: Express server, Neon Auth JWT verification, verified Owner/Admin role lookup against `app_users` + `neon_auth.user`, Staff session router, purchase workflow router, CORS/security headers, health endpoint, generic client error handling, and graceful shutdown.
- Updated `backend/package.json` with `npm start`, `npm run check`, and the `jose` dependency. Updated Admin auth client source and bundle to use `window.INET_API_BASE_URL` and expose the verified Admin token in memory for future API calls.
- Updated fresh-install schema role constraint to allow `owner`, `admin`, and `staff`, matching the existing Neon test branch and Owner bootstrap implementation.
- Added `render.yaml` for a free Singapore Render Web Service, no auto-deploy, and manual `DATABASE_URL` configuration. Render Blueprint planning succeeded: `INET CARENDERIA V22 API — Free Test`, Blueprint `exs-dclt5e29lscs73d0mcg0`. Proposed service name is `inet-carenderia-api-nd2o`, free plan, Singapore region, health check `/health`. Plan requires manual `DATABASE_URL` and has not been approved or applied.
- Read-only Render inspection found no CARENDERIA web service and only one Render Postgres DB, `inet-store-pos-v2-db` (reserved for INET STORE POS). It was not reused and no Render resources have been created.
- CI syntax validation has passed for the Staff UI, Staff auth router, purchase router, and Express server in run `51349077528`; latest commits are awaiting their own backup run.
- Deployment remains blocked pending Owner review/approval of the planned free Render service and setting the dedicated CARENDERIA test-branch `DATABASE_URL`. No paid resource was created; no production database or live Pages code was changed.

- Documentation follow-up: corrected backend README router mount paths to match the implemented root-level API routes (`/auth/me`, `/staff/*`, `/admin/*`). The Render blueprint remains planned only; no `approve_blueprint` action has been taken.
