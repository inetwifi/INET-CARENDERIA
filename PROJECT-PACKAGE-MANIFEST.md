# INET CARENDERIA — PROJECT PACKAGE MANIFEST

Package purpose: give ChatGPT the project source, approved requirements, current checkpoint, and safe continuation instructions in one archive.

## Included in the GitHub source package

- Existing repository files and frontend source (including `index.html`, PWA assets, and current app code).
- `CHATGPT-START-HERE.md` — one-paste continuation prompt and operating rules.
- `MASTER-PROJECT-HANDOFF.md` — approved product requirements and last known project checkpoint.
- `AUTH-RECOVERY-IMPLEMENTATION.md` — secure auth/recovery blueprint.
- `PROJECT-PACKAGE-MANIFEST.md` — this inventory and readiness checklist.
- `.github/workflows/build-project-package.yml` — workflow that builds a ZIP artifact from the GitHub repository.

## Deliberately excluded

- `.git` history and local Git internals.
- `node_modules`, build caches, temporary files.
- `.env*`, API keys, access tokens, passwords, PINs, private keys, database connection strings.
- Production database dumps, customer records, uploaded private files, and unencrypted backups.
- Any secret from Render, Neon, GitHub, SMS/email providers, or personal accounts.

This is intentional: the ZIP is a source-and-context handoff package, not a secret export or a production database backup.

## How to get the ZIP

1. GitHub Actions runs **Build INET CARENDERIA Project ZIP** after this package workflow is committed to `main`.
2. Open the repository's Actions tab and open the latest successful workflow run.
3. Download the artifact named `INET-CARENDERIA-MASTER-PACKAGE`.
4. The artifact is a ZIP containing the repository's safe source and handoff documents.

The ZIP artifact is retained by GitHub Actions according to the repository's artifact-retention policy. The source and instructions remain saved in GitHub even after an artifact expires; rerun the workflow to produce a fresh ZIP.

## Current known gaps — do not mistake documentation for implementation

- Production server-side authentication and role enforcement are not complete.
- Owner/Admin PIN and verified email/SMS recovery are not complete.
- No SMS provider is configured; do not incur fees without Owner approval.
- Backup/restore is not implemented and restore has not been tested.
- Render service connection/deployment must be inspected; do not assume it exists.
- Customer ordering currently remains a browser-local demo until a validated backend API is connected.
- Existing offline outbox is not yet connected to a central sync API.
- Do not claim production readiness until acceptance tests pass.

## Safe next steps

1. Read the current master handoff and inspect the actual main branch.
2. Inspect Render workspace/services without changing production resources.
3. Confirm the intended Render service and PostgreSQL arrangement before creating paid resources.
4. Implement a backend API with server-side session verification and role authorization.
5. Review database migrations on a temporary branch; preserve all existing business records.
6. Test recovery and prove account resets cannot alter business data.
7. Test backups/restores on a separate target.
8. Ask Owner before paid plans, SMS, destructive migrations, production cutover, or any action that could cause downtime.

## Owner-confirmed details

- Owner email: `inetwifisantillan@gmail.com`.
- Owner cellphone number is not yet supplied/verified.
- Temporary bootstrap username/password `admin/admin` is permitted only in a controlled private first-run setup and must be changed immediately. Never ship it as a public production login.
