# INET CARENDERIA — Live build foundation

Existing app retained: `index.html` and GitHub Pages workflow.

## Architecture
- GitHub: source control and static frontend deployment.
- Neon project: `inetwifi` (AWS Singapore, PostgreSQL 18).
- A secure server/API is still required between the browser and Neon. GitHub Pages cannot safely hold a privileged database URL. Do not place Neon credentials in frontend code.

## Database
Apply `database/schema.sql` to the existing Neon project after confirming the target project. It creates the core tables for users, categories, raw inventory, staff stock requests, staff menu, confirmed POS sales, duty shifts, and audit logs. It does not drop or overwrite existing data.

## Important workflow rules
- Staff stock requests do not change inventory quantities.
- Staff menu items are separate from raw inventory.
- Normal POS sales do not require admin approval.
- A sale must save atomically with its line items, cashier, cash received, and change.
- Staff cannot edit a confirmed sale. Admin voids require a reason and audit record.
- Never expose a privileged Neon connection string in browser JavaScript.

## Current status
This repository already contains a static HTML application and a GitHub Pages workflow. The database schema is being added as a foundation. The application is not yet a secure multi-user live system until authentication, server/API authorization, photo storage, and live data synchronization are implemented and tested.
