# INET CARENDERIA V22 — Execution Plan and Verified Audit
Date: 2026-12-22
Repository: https://github.com/inetwifi/INET-CARENDERIA
Base branch: main
Working branch: care-v22-execution

## Purpose
Continue the existing INET CARENDERIA project without rebuilding or redesigning the approved UI. This document records the current verified state and the safe implementation order. It is a work plan, not a claim that the listed features are complete.

## Verified repository state
- Public GitHub repository: inetwifi/INET-CARENDERIA.
- GitHub Pages frontend: https://inetwifi.github.io/INET-CARENDERIA/
- Main app: index.html (single-file HTML/CSS/JS frontend).
- Existing PWA shell: manifest.webmanifest and sw.js.
- Existing Staff auth client: staff-auth-client.js.
- Existing Admin auth client bundle: admin-auth-client.bundle.js.
- Existing Staff auth router foundation: backend/staff-auth-router.mjs.
- Existing database schema: database/schema.sql.
- Existing project handoff and auth blueprint: MASTER-PROJECT-HANDOFF.md and AUTH-RECOVERY-IMPLEMENTATION.md.

## Findings from code and live page
1. The current page still labels customer ordering as demo mode. Customer orders are saved to the current browser's local app state and are not shared to Admin on another phone.
2. The frontend has localStorage persistence plus an IndexedDB snapshot/outbox queue. The queue stores local records but no completed API synchronization worker is connected. It is not yet a central multi-device database sync.
3. The current app's public customer catalog and checkout UI are present. Customer order status defaults to Pending and Unpaid; no live payment provider is configured.
4. The current frontend role selector and page visibility logic are client-side UI behavior. They cannot be treated as authorization. Admin and Staff business APIs must verify real sessions and permissions on the server.
5. The Staff auth client calls /staff routes on window.INET_API_BASE_URL. The static site sets an API URL, but this does not prove that the service is deployed, reachable, correctly configured, or enforcing all business data permissions.
6. The Staff auth router is only an authentication foundation. Its README explicitly says it does not secure the current business screens and needs a trusted Admin session middleware and protected business routes.
7. The PWA manifest currently has an empty icons array. The service worker caches the app shell only; complete offline data synchronization and install icon support are not yet verified.
8. Existing Render workspace inspection found three unrelated services (inet-ai-multibrain, inet-ai-api-f7js, inet-store-pos-v2-demo) and one free PostgreSQL database named inet-store-pos-v2-db. No INET CARENDERIA-specific Render service or database was identified. Do not repurpose the INET STORE POS database without an explicit migration decision and verified separation.
9. The selected architecture in the master handoff is private GitHub source + Render application server + a separate PostgreSQL database. The existing GitHub Pages site should remain available until the replacement is tested.
10. The approved business rules in MASTER-PROJECT-HANDOFF.md remain authoritative: separate raw inventory from cooked menu; staff stock requests do not change stock until Admin reviews and explicitly transfers accepted quantities; confirmed POS sales are permanent and Admin voids are audited; staff see only their own private sales; credential recovery must never modify business records.

## Execution phases

### Phase 1 — Preserve and baseline
- Keep the current GitHub Pages site online.
- Preserve current mobile layout, menu cards, customer cart, POS, stock, staff account UI, reports, and backup controls.
- Add automated syntax checks and smoke tests for the existing frontend.
- Do not publish unfinished backend changes to the public Pages deployment.

### Phase 2 — Backend service and database isolation
- Create a separate INET CARENDERIA backend service in Render connected to this repository's working branch.
- Use a dedicated CARENDERIA PostgreSQL database, not the INET STORE POS database.
- Keep database connection strings, auth secrets, and signing keys in server-side environment variables only.
- Build health check, migrations, and server-side session verification before connecting the frontend.
- Confirm service plan and database retention/expiry before treating hosting as permanent. The inspected POS database is a free plan with an expiry date; this is not a suitable assumed production database.

### Phase 3 — Secure identity and permissions
- Bootstrap the first Owner through a controlled one-time process.
- Use the confirmed Owner email from the master handoff; never expose credentials or OTPs in code or chat.
- Enforce Owner/Admin/Staff roles on every protected API route.
- Staff accounts remain individual; staff resets use one-time codes and force new credentials.
- Owner/Admin password and PIN recovery are separate protected operations.
- Keep authentication tables/services separate from business data. Never clear products, inventory, orders, sales, reports, or uploaded assets during password/PIN recovery.
- Configure trusted origins, CORS, rate limiting, audit logs, session expiry/revocation, and database permissions/RLS before production.

### Phase 4 — Shared business data
- Public menu read endpoint.
- Customer order creation endpoint with validation, server-generated order number, idempotency key, Pending/Unpaid defaults, and safe status tracking.
- Admin order inbox and order status updates.
- Inventory, menu, stock request, duty, POS sales, reports, and activity APIs.
- Confirmed sale plus sale lines must commit atomically in one database transaction.
- Staff scope enforced on server; no client-only filtering.
- Admin stock request review must preserve original request and record item-level revisions, removals, explicit transfer quantities, actor, timestamps, and audit trail.

### Phase 5 — Offline-first sync
- IndexedDB is the durable local queue.
- Every queued write receives a stable idempotency key.
- Sync worker sends queued data to API with retry/backoff and records server acknowledgement.
- Conflict rules must be explicit; do not overwrite newer central stock or sales.
- Admin manual UPDATE fetches central changes and shows last successful sync time.
- Show Pending, Synced, and Failed states. A local-only staff sale must not be represented as visible to Admin until acknowledged by server.

### Phase 6 — Production readiness
- Add PWA icons and verify install/update behavior on Android/OPPO.
- Test online and offline on at least two devices.
- Test duplicate order/sale prevention, failed network recovery, permissions, account recovery/data separation, backup and restore.
- Configure separate database and uploaded-image backups; perform a restore drill.
- Do not launch real customer orders or payments until security and end-to-end acceptance tests pass.

## Explicit non-goals / safeguards
- Do not redesign the approved dashboard without Owner approval.
- Do not delete or overwrite the existing Pages app.
- Do not repurpose another project's database.
- Do not put database credentials in browser JavaScript.
- Do not enable paid SMS, paid add-ons, or paid hosting without Owner approval.
- Do not activate real GCash collection or mark orders paid without verified payment evidence.
- Do not claim production readiness from a successful static-site deployment.

## Current status at checkpoint
- Working branch created from the latest main commit: care-v22-execution.
- No production resources have been created or modified.
- No live customer data, staff accounts, or existing database records have been changed.
- Next implementation task: inspect backend router and current database migration state, then build the isolated API service and database schema on this branch with automated tests before deployment.
