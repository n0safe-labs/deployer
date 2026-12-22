-- 0311_database_pitr_ha_operations_volume_schedules.sql
-- expand-contract: contract
-- G09 F3/F4:
--   * PITR restore history / rollback metadata on database_restore_points
--   * durable claim/lease/heartbeat state on database_operations
--   * persisted service-volume backup schedules and their execution ledger
-- Hand-written and idempotent on a restored volume.

-- ── database_operations: durable claim/lease/reaper state ──────────────────
DO $$
BEGIN
    ALTER TYPE "database_operation_kind" ADD VALUE IF NOT EXISTS 'drill';
EXCEPTION
    WHEN undefined_object THEN NULL;
END $$;
--> statement-breakpoint

DO $$
BEGIN
    ALTER TYPE "database_operation_kind" ADD VALUE IF NOT EXISTS 'import';
EXCEPTION
    WHEN undefined_object THEN NULL;
END $$;
--> statement-breakpoint

ALTER TABLE "database_operations"
    ADD COLUMN IF NOT EXISTS "state" text DEFAULT 'pending' NOT NULL;
--> statement-breakpoint

ALTER TABLE "database_operations"
    ADD COLUMN IF NOT EXISTS "lease_owner" text;
--> statement-breakpoint

ALTER TABLE "database_operations"
    ADD COLUMN IF NOT EXISTS "lease_expires_at" timestamp with time zone;
--> statement-breakpoint

ALTER TABLE "database_operations"
    ADD COLUMN IF NOT EXISTS "heartbeat_at" timestamp with time zone;
--> statement-breakpoint

ALTER TABLE "database_operations"
    ADD COLUMN IF NOT EXISTS "interrupted_at" timestamp with time zone;
--> statement-breakpoint

UPDATE "database_operations"
    SET "state" = "status"::text
    WHERE "state" = 'pending' AND "status"::text <> 'pending';
--> statement-breakpoint

-- One active drill per database, across replicas. The immutable helper reads
-- the enum as text so the newly-added enum value is not referenced directly in
-- this transaction (Postgres forbids both direct new-enum use and the built-in
-- enum-to-text cast in an index predicate).
CREATE OR REPLACE FUNCTION "deployer_database_operation_kind_text"(
    kind "database_operation_kind"
) RETURNS text
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $$ SELECT kind::text $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "database_operations_drill_active_uidx"
    ON "database_operations" ("database_id")
    WHERE "deployer_database_operation_kind_text"("kind") = 'drill'
      AND "status" IN ('pending', 'running');
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "database_operations_lease_expires_idx"
    ON "database_operations" ("status", "lease_expires_at");
--> statement-breakpoint

-- ── database_restore_points: history + rollback evidence ───────────────────
ALTER TABLE "database_restore_points"
    ADD COLUMN IF NOT EXISTS "recovered_volume" text;
--> statement-breakpoint

ALTER TABLE "database_restore_points"
    ADD COLUMN IF NOT EXISTS "previous_volume" text;
--> statement-breakpoint

ALTER TABLE "database_restore_points"
    ADD COLUMN IF NOT EXISTS "timeline" integer;
--> statement-breakpoint

ALTER TABLE "database_restore_points"
    ADD COLUMN IF NOT EXISTS "system_identifier" text;
--> statement-breakpoint

ALTER TABLE "database_restore_points"
    ADD COLUMN IF NOT EXISTS "rolled_back_at" timestamp with time zone;
--> statement-breakpoint

ALTER TABLE "database_restore_points"
    ADD COLUMN IF NOT EXISTS "rollback_of_restore_point_id" uuid;
--> statement-breakpoint

ALTER TABLE "database_restore_points"
    ADD COLUMN IF NOT EXISTS "rollback_requested_by" text;
--> statement-breakpoint

ALTER TABLE "database_restore_points"
    DROP CONSTRAINT IF EXISTS "database_restore_points_rollback_of_restore_point_id_fk";
--> statement-breakpoint

ALTER TABLE "database_restore_points"
    ADD CONSTRAINT "database_restore_points_rollback_of_restore_point_id_fk"
    FOREIGN KEY ("rollback_of_restore_point_id")
        REFERENCES "database_restore_points"("id")
        ON DELETE SET NULL ON UPDATE NO ACTION;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "database_restore_points_database_requested_idx"
    ON "database_restore_points" ("database_id", "requested_at" DESC);
--> statement-breakpoint

-- ── service-volume backup schedules ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "service_volume_backup_schedules" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "service_id" uuid NOT NULL,
    "volume_name" text NOT NULL,
    "cron" text NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "retention" integer DEFAULT 7 NOT NULL,
    "last_run_at" timestamp with time zone,
    "next_run_at" timestamp with time zone,
    "last_status" text,
    "last_error" text,
    "created_by" text NOT NULL,
    "updated_by" text NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "service_volume_backup_schedules_service_id_fk"
        FOREIGN KEY ("service_id") REFERENCES "services"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "service_volume_backup_schedules_retention_check"
        CHECK ("retention" BETWEEN 1 AND 100)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "service_volume_backup_schedules_service_volume_uidx"
    ON "service_volume_backup_schedules" ("service_id", "volume_name");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "service_volume_backup_schedules_due_idx"
    ON "service_volume_backup_schedules" ("enabled", "next_run_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "service_volume_backup_runs" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "schedule_id" uuid,
    "service_id" uuid NOT NULL,
    "volume_name" text NOT NULL,
    "trigger_kind" text NOT NULL,
    "status" text DEFAULT 'running' NOT NULL,
    "backup_id" uuid,
    "size_bytes" bigint DEFAULT 0 NOT NULL,
    "error" text,
    "started_at" timestamp with time zone DEFAULT now() NOT NULL,
    "finished_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "service_volume_backup_runs_schedule_id_fk"
        FOREIGN KEY ("schedule_id") REFERENCES "service_volume_backup_schedules"("id")
        ON DELETE SET NULL ON UPDATE NO ACTION,
    CONSTRAINT "service_volume_backup_runs_service_id_fk"
        FOREIGN KEY ("service_id") REFERENCES "services"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "service_volume_backup_runs_trigger_check"
        CHECK ("trigger_kind" IN ('scheduled', 'manual')),
    CONSTRAINT "service_volume_backup_runs_status_check"
        CHECK ("status" IN ('running', 'succeeded', 'failed'))
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "service_volume_backup_runs_schedule_started_idx"
    ON "service_volume_backup_runs" ("schedule_id", "started_at" DESC);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "service_volume_backup_runs_service_started_idx"
    ON "service_volume_backup_runs" ("service_id", "started_at" DESC);
