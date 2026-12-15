-- 0263_managed_db_backup_offsite.sql
-- F09: managed-database backups record their destination and the offsite copy
-- states produced by the shared S3-compatible backup destination.
-- See packages/schema/src/global/runtime/managed-database.ts
-- (`databaseBackupExecutions` destination/remote/secondary).
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- Conditional ADD COLUMN and DROP/ADD CONSTRAINT match the F07/F08 migration
-- style, so a restored volume that kept the DDL can re-run this safely.

ALTER TABLE "database_backup_executions"
    ADD COLUMN IF NOT EXISTS "destination" text DEFAULT 'local' NOT NULL;
--> statement-breakpoint

ALTER TABLE "database_backup_executions"
    ADD COLUMN IF NOT EXISTS "remote" jsonb;
--> statement-breakpoint

ALTER TABLE "database_backup_executions"
    ADD COLUMN IF NOT EXISTS "secondary" jsonb;
--> statement-breakpoint

ALTER TABLE "database_backup_executions"
    DROP CONSTRAINT IF EXISTS "database_backup_executions_destination_check";
--> statement-breakpoint

ALTER TABLE "database_backup_executions"
    ADD CONSTRAINT "database_backup_executions_destination_check"
    CHECK ("destination" IN ('local', 's3'));
--> statement-breakpoint

-- The schedule destination is now one of these two labels as well; the comment
-- on the table column in Drizzle (`managed-database.ts`) is updated to match.
