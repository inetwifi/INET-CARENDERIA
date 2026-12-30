# INET CARENDERIA — ChatGPT START HERE

Read this file first, then read the following files in order:
1. `MASTER-PROJECT-HANDOFF.md` — approved requirements, current project state, last stopping point.
2. `AUTH-RECOVERY-IMPLEMENTATION.md` — authentication, recovery, and business-data separation blueprint.
3. `PROJECT-PACKAGE-MANIFEST.md` — package contents, exclusions, and what is still needed.

## One-paste continuation prompt

CONTINUE INET CARENDERIA FROM THE CURRENT GITHUB STATE. Read CHATGPT-START-HERE.md, MASTER-PROJECT-HANDOFF.md, AUTH-RECOVERY-IMPLEMENTATION.md, and PROJECT-PACKAGE-MANIFEST.md first. The live/production branch is main; the current V3 cleanup candidate is cleanup/master-conflict-audit. Inspect both branches and compare them before editing. Do not overwrite main or switch GitHub Pages until the candidate is reviewed, all required tests pass, and the Owner explicitly approves merge/cutover. Preserve the approved mobile dashboard structure and all existing business data. Do not restart from zero, do not use Floot, and do not claim a feature is complete unless implemented and tested. Current hosting direction is private GitHub repository + Render application server + separate PostgreSQL database. Inspect Render service/workspace and environment configuration without changing production resources. Finish server-side Owner/Admin/Staff authentication, separate Owner/Admin PIN challenge, permissions, and verified recovery. Account/password/PIN reset must never change products, photos, inventory, stock movements, requests, sales, income, expenses, capital, orders, or transaction history. No paid service, SMS, live database migration, deployment cutover, destructive migration, or production credential changes without explicit Owner approval. Never ask the Owner to paste passwords, PINs, API keys, or database connection strings into chat; use secure provider dashboards/environment-variable flows. Verify every commit and report what changed, what remains, and tests actually run.

## Operating rules for ChatGPT

- Treat main as the live/production source of truth and cleanup/master-conflict-audit as the V3 review candidate until the Owner approves promotion; fetch both branches before editing.
- Do not assume a prior summary is newer than the actual branch. Inspect latest commit and working files.
- Make additive, reversible changes where possible. Do not overwrite working app code or redesign the approved dashboard without approval.
- Preserve business data. Before schema changes, inspect current schema and data; use a migration plan and test branch.
- Never commit `.env`, credentials, tokens, passwords, PINs, private keys, database dumps, customer personal data, or production uploads.
- Do not invent provider IDs, Render services, database schemas, phone numbers, or deployment status.
- Do not expose secret values in reports, logs, source code, frontend JavaScript, or GitHub issues.
- Ask only when a decision, authorization, or missing fact is genuinely required. Explain the exact action and any cost/risk.
- After each meaningful change, commit to GitHub, fetch/verify the committed file, and report the commit SHA.
- Keep the live Pages demo intact until backend/auth/data migration is proven and Owner approves cutover.
