-- 0264_backup_schedule_controls.sql
-- F09: backup schedule pause/resume state and the schedule audit trail.
-- See packages/schema/src/global/runtime/managed-database.ts
-- (`databaseBackupSchedules.pausedAt/pausedBy` and
-- `databaseBackupScheduleEvents`).
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- Conditional ADD COLUMN, CREATE TABLE/INDEX and named constraints keep this
-- safe to re-run on a restored volume that already kept the DDL.

ALTER TABLE "database_backup_schedules"
    ADD COLUMN IF NOT EXISTS "paused_at" timestamp with time zone;
--> statement-breakpoint

ALTER TABLE "database_backup_schedules"
    ADD COLUMN IF NOT EXISTS "paused_by" text;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "database_backup_schedule_events" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "schedule_id" uuid,
    "database_id" uuid NOT NULL,
    "cron" text NOT NULL,
    "kind" text NOT NULL,
    "actor" text,
    "summary" text NOT NULL,
    "changes" jsonb,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "database_backup_schedule_events_schedule_id_fk"
        FOREIGN KEY ("schedule_id") REFERENCES "database_backup_schedules"("id")
        ON DELETE SET NULL ON UPDATE NO ACTION,
    CONSTRAINT "database_backup_schedule_events_database_id_fk"
        FOREIGN KEY ("database_id") REFERENCES "managed_databases"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "database_backup_schedule_events_kind_check"
        CHECK ("kind" IN ('created', 'updated', 'paused', 'resumed', 'deleted'))
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "database_backup_schedule_events_database_created_idx"
    ON "database_backup_schedule_events" ("database_id", "created_at" DESC);
