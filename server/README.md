# INET CARENDERIA Auth API (branch preview)

## Deploy target
Deploy this branch with Render using **Root Directory** `server`.
- Build command: `npm install`
- Start command: `npm start`
- Runtime: Node.js 20 or newer

## Required environment
- `DATABASE_URL`: private connection string for the dedicated CARENDERIA PostgreSQL database.
- `NODE_ENV=production`
- `BOOTSTRAP_ADMIN_ENABLED=true` only during the controlled first Owner setup. After the Owner has changed the default username/password and enrolled a PIN, set it to `false` and redeploy.
- `APP_ORIGINS`: optional comma-separated extra trusted browser origins. Same-origin requests are accepted automatically.

## Database migration
After confirming the dedicated CARENDERIA database and taking a verified backup, apply in order:
1. `../database/migrations/001_auth_foundation.sql`
2. `../database/migrations/002_first_run_owner_setup.sql`
3. `../database/migrations/003_auth_session_stages.sql`

Do not use the unrelated INET STORE POS database. These migrations add authentication fields/tables and expand the app user role constraint; they do not reset business tables or records.

## First Owner setup
1. Open the app login portal.
2. First login only: username `admin`, password `admin`.
3. Immediately choose a new username and password (minimum 10 characters).
4. Create and confirm a private six-digit PIN.
5. Turn `BOOTSTRAP_ADMIN_ENABLED` off.

The server stores password/PIN hashes, never plaintext. Do not commit secrets or paste credentials into chat. This is a setup branch and is not production until database migrations, Render environment, browser/API flow, authorization and backup tests are completed.
