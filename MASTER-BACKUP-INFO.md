# INET CARENDERIA MASTER BACKUP

This file accompanies the source archive built from the `cleanup/master-conflict-audit` branch. The GitHub Actions artifact is the authoritative ZIP for the exact workflow run commit.

## Purpose
- Preserve the complete tracked project source and project documentation in one ZIP.
- Resume development from the recorded branch and commit without restarting from zero.
- Treat the GitHub repository as the source of truth; this ZIP is a point-in-time snapshot.

## Safety exclusions
The archive workflow intentionally excludes Git internals, dependency folders, environment files and secrets, private keys/certificates, database dumps and local database files, caches, and previous build output. These exclusions prevent credentials and machine-specific or live business data from being bundled.

## Restore
1. Extract the ZIP into a new folder.
2. Read `CHATGPT-START-HERE.md`, `MASTER-PROJECT-HANDOFF.md`, `AUTH-RECOVERY-IMPLEMENTATION.md`, and `PROJECT-PACKAGE-MANIFEST.md`.
3. Use the branch and exact commit recorded in this file to compare against GitHub before editing.
4. Never overwrite the live database with a source archive. Database migrations must be reviewed and applied separately with a verified backup.

## Snapshot metadata
- Repository: `inetwifi/INET-CARENDERIA`
- Branch: `cleanup/master-conflict-audit`
- Snapshot commit: recorded in the archive build and current GitHub branch HEAD.
- This ZIP is source/documentation backup, not a production database backup.
