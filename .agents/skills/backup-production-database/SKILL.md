---
name: backup-production-database
description: Create and verify a Supabase backup for authorized production booking work, including production migrations, cleanup and bulk updates. For local worktree databases use developer-workflow instead.
---

# Backup Production Database

Create a private, timestamped production snapshot and prove that its booking data restores successfully before reporting completion.

## Workflow

1. Confirm the task authorizes production access. Work from the repository root.
2. In a development worktree, set `BACKUP_ENV_FILE` to an existing private file outside the checkout containing `DATABASE_URL`. Set `BACKUP_OUTPUT_ROOT` to a private directory outside the worktree. Never print credentials or copy them into the project.
3. The [backup script](scripts/backup_production_database.sh) uses the Supabase CLI or `npx`. If neither is available, it also accepts `CODEX_NODE_BIN` and `CODEX_PNPM_BIN` pointing to Node and pnpm in either agent's environment.
4. Run the script with a short purpose for the backup.

   ```bash
   .agents/skills/backup-production-database/scripts/backup_production_database.sh pre-booking-cleanup
   ```

5. Keep production access read-only. Perform restore checks only in the temporary local container.
6. Do not run the planned destructive operation unless the script finishes with `Backup verified successfully`.
7. Report the backup path, table counts, restore-test result, and the fact that Storage object files are excluded.

## Guarantees and guardrails

- Export roles, schema, Auth metadata, public application data, and Storage metadata.
- Export a second public-only data file for standalone restoration checks.
- Include uncompressed and compressed data, a manifest, and SHA-256 checksums.
- Restore roles, schema, and public data into an isolated temporary Supabase Postgres container.
- Verify booking-related row counts and confirm there are no orphaned cost items, occupancies, payments, or security deposits.
- Remove only the temporary validation container. Retain a failed backup directory for diagnosis.
- Use restrictive directory and file permissions. The script's default output directory, `supabase/backups/`, is Git-ignored.
- Never commit, upload, quote, or expose backup contents or database credentials.
- Treat the backup as containing production customer, authentication, and financial data.
- Note that Storage database metadata is included but Storage object files are not.

## Script

The script also accepts `SUPABASE_VERSION` and `VALIDATION_IMAGE` overrides.
