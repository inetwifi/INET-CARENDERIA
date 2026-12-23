# INET CARENDERIA V22 — Staff Shopping Order & Admin Purchase Workflow
Working branch: feature/staff-purchase-order-workflow
Base branch: care-v22-execution
Status: approved workflow specification and additive database migration prepared. Frontend/API integration remains a separate implementation phase.

## 1. Safeguards
- Continue the existing V22 repository. Do not rebuild from zero.
- Preserve the approved dashboard, navigation, colors, card structure, customer storefront, POS, inventory, staff features, and business records.
- Do not publish unfinished work to the live GitHub Pages site.
- No Floot. No paid hosting, SMS, or add-ons without explicit Owner approval.
- No destructive database operations.
- Accepting an order is not receiving stock. Receiving stock does not automatically create a Master List item.
- Old transactions retain their own item, variant, unit, quantity, and price snapshots.

## 2. Staff Portal layout
Use the existing V22 Staff Portal styling and mobile-first components. Do not create a new global dashboard theme.

### Screen A — My Shopping Orders
1. Header with page title, staff name, and online/offline indicator.
2. Existing Master Items: search; each row shows item, variant, unit, and read-only current Master List price. Staff edits quantity only.
3. New Item Request: item name, quantity, and unit only. No price input. Label: NEW ITEM — FOR ADMIN REVIEW.
4. Order summary: same item + same variant merges into one line; different variants stay separate. Show estimated subtotal only for existing Master Items with known prices. New items display “Price set by Admin after purchase”, not ₱0.
5. Remarks, Save Draft, Submit Order.
6. Status: Draft / Pending Sync / Pending Admin / Accepted / Rejected / Purchase Recording / Received.

### Screen B — Draft and offline behavior
- Save every edit to IndexedDB, not component memory alone.
- Show Saved locally and last-saved time.
- An offline submission stays Pending Sync until the server acknowledges it.
- Stable idempotency key prevents duplicate submission after reconnect.
- Staff can edit drafts. Submitted orders are locked; corrections require a new revision or Admin-recorded amendment with an audit reason.

## 3. Admin Pending Orders
Place inside the existing Admin navigation under Stock Orders (From Staff).

### Screen C — Order Inbox
- Filters: Pending, Accepted, Rejected, Purchase Recording, Received.
- Each card shows order number, staff, branch if available, submitted date/time, item count, and status.

### Screen D — Order Review
Before Accept/Reject, show staff name/ID, order number, submitted date/time, every requested item, variant, requested quantity/unit, existing/new-item label, read-only Master List price snapshot for existing items, remarks, and sync metadata.

Actions: Accept; Reject (reason required); View audit history.

Accept changes only order status and reviewer/timestamp. It does not create a Master List item, create stock, increase inventory, post expense, or set actual purchase price.

## 4. Purchase Recording
After acceptance, Admin opens a separate Record Purchase step.

Per line, record actual received quantity, actual unit purchase price, unit, optional supplier/receipt reference, receiving date/time, and notes/discrepancy reason.

Line amount = actual received quantity × actual unit price.
Purchase total = sum of received line amounts.
Requested, approved, ordered, and actually received quantities remain separate.
Post to purchase/expense records only through a confirmed receiving transaction, never at Accept time.

## 5. Optional Master Inventory decision
For each received line, Admin explicitly chooses:
- Add received quantity to existing Master Item.
- Create new Master Item and add received quantity.
- Keep purchase record only — do not add to inventory.

Only actual received quantity can be added. Existing stock is incremented, never overwritten. New items are created only after actual receipt and explicit Admin confirmation. If purchase-only is selected, retain purchase/expense evidence and do not touch inventory. Inventory addition, stock movement, and audit record must be one database transaction.

## 6. Permanent identities and data model
- Master item: stable UUID, category, name, variant, unit, current cost price, current quantity.
- Order header: UUID, human-readable order number, staff, status, submitted timestamp, remarks, idempotency key.
- Order line: UUID, optional master item UUID, immutable item/variant/unit/price snapshots, requested quantity, optional Admin-approved quantity.
- Purchase header: separate UUID linked to one accepted order; supplier, receipt reference, recorded/received timestamps, Admin actor.
- Purchase line: linked to order line; actual received quantity and actual unit price snapshots; inventory decision.
- Inventory movement: append-only evidence for every stock addition.
- Audit: append-only actor/action/entity/before/after/reason/timestamp.

## 7. Status flow
DRAFT → PENDING_SYNC (offline only) → PENDING_ADMIN → ACCEPTED or REJECTED → PURCHASE_DRAFT → PARTIALLY_RECEIVED or RECEIVED.

ACCEPTED is not RECEIVED. Rejected orders cannot be received. Partial receipts are supported and separately audited.

## 8. Implementation sequence
1. Preserve the existing care-v22-execution branch as the known-good checkpoint.
2. Add this design spec and the additive SQL migration on this feature branch.
3. Review schema dependencies and run migration on a separate test database/branch first.
4. Implement API routes with server-side Staff/Admin session and role checks.
5. Implement Staff Portal using existing V22 components/styles.
6. Implement Admin Inbox and Order Review.
7. Implement Purchase Recording and explicit inventory decision.
8. Implement IndexedDB drafts/outbox, retry/backoff, idempotency, and server acknowledgements.
9. Add tests and two-device online/offline acceptance tests.
10. Only after Owner review, merge/deploy. Keep the live GitHub Pages build untouched until tested.

## 9. Planned API contract
- GET /api/staff/master-items — Staff sees allowed item names, variants, units, and read-only prices.
- POST /api/staff/purchase-orders — create order with idempotency key.
- GET /api/staff/purchase-orders — Staff sees own orders only.
- GET /api/admin/purchase-orders?status=pending — Admin inbox.
- GET /api/admin/purchase-orders/:id — full review details.
- POST /api/admin/purchase-orders/:id/accept — accept only; no inventory mutation.
- POST /api/admin/purchase-orders/:id/reject — reject with required reason.
- POST /api/admin/purchase-orders/:id/purchase — create/edit purchase draft after acceptance.
- POST /api/admin/purchases/:id/receive — record actual receipt and selected inventory action atomically.
- GET /api/admin/purchases/:id/audit — audit history.

Every write route verifies session and role on the server, validates quantities/prices, enforces idempotency, and writes an audit event. Hiding buttons in the frontend is not security.

## 10. Auto-save and project recovery
### A. App data auto-save
- Draft orders and unsent changes save to IndexedDB after each edit (debounced) and on page visibility change / before unload as a best-effort final flush.
- Show saved state and timestamp.
- Outbox items use stable idempotency keys and remain until server acknowledgement.
- Never delete local queued data just because a request timed out.
- On app restart, restore unfinished drafts and pending sync items.
- Browser storage is not a substitute for server backup. User-cleared browser data or lost phone storage can destroy unsynced local-only data.

### B. Source code, design, and scripts auto-checkpoint
- All code, SQL, design specs, tests, and handoff notes are committed to this GitHub feature branch in small checkpoints.
- Each completed phase gets its own commit; Git history retains prior versions.
- Do not edit live main while work is incomplete.
- At the end of each work session, update PROJECT-RESUME-CHECKPOINT.md with exact branch, commit, files changed, tests run, and next step.
- GitHub Actions should run syntax/tests and build a downloadable project backup artifact on each push.
- A stopped conversation does not automatically save uncommitted work. The reliable save point is a successful GitHub commit/push.

## 11. Acceptance tests
- Staff cannot edit Master Item name, variant, or price.
- Staff can adjust quantity and request a new item without a price.
- Same item+variant merges; different variants remain separate.
- Staff cannot see Admin approval, purchase costs, other Staff orders, or Admin reports.
- Accepting does not alter Master List, inventory quantity, or expenses.
- Reject requires a reason and preserves the request.
- Purchase total uses actual received quantity × actual unit price.
- Partial receipt is supported.
- Purchase-only does not change inventory.
- Add-to-existing increments stock and writes one movement record atomically.
- Create-new requires actual receipt and explicit Admin confirmation.
- Retrying the same request cannot create duplicate orders, purchases, or stock movements.
- Reload/offline restart restores drafts and outbox records.
- No existing product, stock, sale, expense, customer order, photo, or transaction history is deleted or overwritten.
- No production claim until tests pass on a separate test database and at least two devices.

## 12. Current implementation truth
This branch begins as a protected development workspace. The visual workflow and additive migration are preparation artifacts; they do not mean the screens, APIs, or live database have been deployed. Existing live V22 remains unchanged.
