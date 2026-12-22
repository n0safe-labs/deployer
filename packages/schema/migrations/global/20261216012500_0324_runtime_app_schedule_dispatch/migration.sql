-- 0324_runtime_app_schedule_dispatch.sql
-- H02 F2: due-schedule dispatch leases, external K8s/Nomad target config and
-- schedule run external resource/refusal fields. Idempotent for restored volumes.

ALTER TABLE "runtime_app_schedules"
    ADD COLUMN IF NOT EXISTS "dispatch_lease_owner" text;
--> statement-breakpoint

ALTER TABLE "runtime_app_schedules"
    ADD COLUMN IF NOT EXISTS "dispatch_lease_expires_at" timestamp with time zone;
--> statement-breakpoint

ALTER TABLE "runtime_app_schedules"
    ADD COLUMN IF NOT EXISTS "external_cluster_id" text DEFAULT '' NOT NULL;
--> statement-breakpoint

ALTER TABLE "runtime_app_schedules"
    ADD COLUMN IF NOT EXISTS "external_namespace" text DEFAULT '' NOT NULL;
--> statement-breakpoint

ALTER TABLE "runtime_app_schedules"
    ADD COLUMN IF NOT EXISTS "external_datacenter" text DEFAULT '' NOT NULL;
--> statement-breakpoint

ALTER TABLE "runtime_app_schedules"
    ADD COLUMN IF NOT EXISTS "external_job_name" text DEFAULT '' NOT NULL;
--> statement-breakpoint

ALTER TABLE "runtime_app_schedules"
    DROP CONSTRAINT IF EXISTS "runtime_app_schedules_dispatch_lease_owner_check";
--> statement-breakpoint

ALTER TABLE "runtime_app_schedules"
    ADD CONSTRAINT "runtime_app_schedules_dispatch_lease_owner_check"
    CHECK ("dispatch_lease_owner" IS NULL OR char_length("dispatch_lease_owner") BETWEEN 1 AND 128);
--> statement-breakpoint

ALTER TABLE "runtime_app_schedules"
    DROP CONSTRAINT IF EXISTS "runtime_app_schedules_dispatch_lease_pair_check";
--> statement-breakpoint

ALTER TABLE "runtime_app_schedules"
    ADD CONSTRAINT "runtime_app_schedules_dispatch_lease_pair_check"
    CHECK (("dispatch_lease_owner" IS NULL) = ("dispatch_lease_expires_at" IS NULL));
--> statement-breakpoint

ALTER TABLE "runtime_app_schedules"
    DROP CONSTRAINT IF EXISTS "runtime_app_schedules_external_target_check";
--> statement-breakpoint

ALTER TABLE "runtime_app_schedules"
    ADD CONSTRAINT "runtime_app_schedules_external_target_check"
    CHECK (char_length("external_cluster_id") <= 128 AND char_length("external_namespace") <= 128 AND char_length("external_datacenter") <= 128 AND char_length("external_job_name") <= 128);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "runtime_app_schedules_claim_idx"
    ON "runtime_app_schedules" ("enabled", "next_run_at", "dispatch_lease_expires_at")
    WHERE "enabled" = true;
--> statement-breakpoint

ALTER TABLE "runtime_app_schedule_runs"
    ADD COLUMN IF NOT EXISTS "external_provider" text;
--> statement-breakpoint

ALTER TABLE "runtime_app_schedule_runs"
    ADD COLUMN IF NOT EXISTS "external_cluster_id" text DEFAULT '' NOT NULL;
--> statement-breakpoint

ALTER TABLE "runtime_app_schedule_runs"
    ADD COLUMN IF NOT EXISTS "external_namespace" text DEFAULT '' NOT NULL;
--> statement-breakpoint

ALTER TABLE "runtime_app_schedule_runs"
    ADD COLUMN IF NOT EXISTS "external_name" text;
--> statement-breakpoint

ALTER TABLE "runtime_app_schedule_runs"
    ADD COLUMN IF NOT EXISTS "external_uid" text;
--> statement-breakpoint

ALTER TABLE "runtime_app_schedule_runs"
    ADD COLUMN IF NOT EXISTS "external_status" text;
--> statement-breakpoint

ALTER TABLE "runtime_app_schedule_runs"
    ADD COLUMN IF NOT EXISTS "spec_hash" text;
--> statement-breakpoint

ALTER TABLE "runtime_app_schedule_runs"
    ADD COLUMN IF NOT EXISTS "refusal_code" text;
--> statement-breakpoint

ALTER TABLE "runtime_app_schedule_runs"
    ADD COLUMN IF NOT EXISTS "dependency" text;
--> statement-breakpoint

ALTER TABLE "runtime_app_schedule_runs"
    ADD COLUMN IF NOT EXISTS "manual_path" text;
--> statement-breakpoint

ALTER TABLE "runtime_app_schedule_runs"
    DROP CONSTRAINT IF EXISTS "runtime_app_schedule_runs_external_provider_check";
--> statement-breakpoint

ALTER TABLE "runtime_app_schedule_runs"
    ADD CONSTRAINT "runtime_app_schedule_runs_external_provider_check"
    CHECK ("external_provider" IS NULL OR "external_provider" IN ('kubernetes', 'nomad'));
--> statement-breakpoint

ALTER TABLE "runtime_app_schedule_runs"
    DROP CONSTRAINT IF EXISTS "runtime_app_schedule_runs_external_status_check";
--> statement-breakpoint

ALTER TABLE "runtime_app_schedule_runs"
    ADD CONSTRAINT "runtime_app_schedule_runs_external_status_check"
    CHECK ("external_status" IS NULL OR "external_status" IN ('pending', 'provisioned', 'active', 'suspended', 'failed', 'deleted', 'unknown'));
--> statement-breakpoint

ALTER TABLE "runtime_app_schedule_runs"
    DROP CONSTRAINT IF EXISTS "runtime_app_schedule_runs_spec_hash_check";
--> statement-breakpoint

ALTER TABLE "runtime_app_schedule_runs"
    ADD CONSTRAINT "runtime_app_schedule_runs_spec_hash_check"
    CHECK ("spec_hash" IS NULL OR "spec_hash" ~ '^[0-9a-f]{64}$');
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_schedule_runs_schedule_slot_uidx"
    ON "runtime_app_schedule_runs" ("schedule_id", "scheduled_for")
    WHERE "scheduled_for" IS NOT NULL;
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_schedule_runs_external_name_uidx"
    ON "runtime_app_schedule_runs" ("external_provider", "external_cluster_id", "external_namespace", "external_name")
    WHERE "external_name" IS NOT NULL;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "runtime_app_schedule_runs_external_status_idx"
    ON "runtime_app_schedule_runs" ("external_provider", "external_status", "updated_at");
