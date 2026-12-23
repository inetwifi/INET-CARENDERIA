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
