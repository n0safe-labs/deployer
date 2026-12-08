-- 0105_db_safety.sql
-- Data-operations safety: managed-database backup restore drills.
--
-- A drill restores the newest encrypted artifact into a generated scratch
-- database, verifies the recorded SHA-256 and probes the restored schema. The
-- result is stored BESIDE the artifact it verified (not in a separate table):
-- a drill is a fact about one execution, and retention already deletes an
-- execution with its artifact. `null` means the artifact has never been
-- drilled. The index keeps "newest succeeded artifact per database" cheap for
-- the drill scheduler.

ALTER TABLE "database_backup_executions" ADD COLUMN "drill" jsonb;--> statement-breakpoint
CREATE INDEX "database_backup_executions_database_status_started_idx" ON "database_backup_executions" ("database_id","status","started_at");
