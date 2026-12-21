# INET CARENDERIA — ChatGPT START HERE

Read this file first, then read the following files in order:
1. `MASTER-PROJECT-HANDOFF.md` — approved requirements, current project state, last stopping point.
2. `AUTH-RECOVERY-IMPLEMENTATION.md` — authentication, recovery, and business-data separation blueprint.
3. `PROJECT-PACKAGE-MANIFEST.md` — package contents, exclusions, and what is still needed.

## One-paste continuation prompt

CONTINUE INET CARENDERIA FROM THE LATEST GITHUB MAIN BRANCH. Read CHATGPT-START-HERE.md, MASTER-PROJECT-HANDOFF.md, AUTH-RECOVERY-IMPLEMENTATION.md, and PROJECT-PACKAGE-MANIFEST.md first. Inspect the actual repository and current hosting/database state before editing. Preserve the approved mobile dashboard structure and existing business data. Do not restart from zero, do not use Floot, and do not claim a feature is complete unless it is implemented and tested. Current hosting direction is private GitHub repository + Render application server + separate PostgreSQL database. Keep the existing GitHub Pages demo available until migration is verified. Next priority: inspect Render services/workspace, prepare the backend/API, and implement real server-side Owner/Admin/Staff authentication, permissions, PIN and verified recovery. Account/password/PIN reset must never change products, photos, inventory, stock movements, requests, sales, income, expenses, capital, orders, or transaction history. No paid service, SMS, deployment cutover, destructive migration, or production credential changes without explicit Owner approval. Never ask the Owner to paste passwords, PINs, API keys, or database connection strings into chat; use secure provider dashboards/environment-variable flows. Verify every commit and report what changed, what remains, and tests actually run.

## Operating rules for ChatGPT

- Treat GitHub main as the source of truth; fetch current files before editing.
- Do not assume a prior summary is newer than the actual branch. Inspect latest commit and working files.
- Make additive, reversible changes where possible. Do not overwrite working app code or redesign the approved dashboard without approval.
- Preserve business data. Before schema changes, inspect current schema and data; use a migration plan and test branch.
- Never commit `.env`, credentials, tokens, passwords, PINs, private keys, database dumps, customer personal data, or production uploads.
- Do not invent provider IDs, Render services, database schemas, phone numbers, or deployment status.
- Do not expose secret values in reports, logs, source code, frontend JavaScript, or GitHub issues.
- Ask only when a decision, authorization, or missing fact is genuinely required. Explain the exact action and any cost/risk.
- After each meaningful change, commit to GitHub, fetch/verify the committed file, and report the commit SHA.
- Keep the live Pages demo intact until backend/auth/data migration is proven and Owner approves cutover.
