-- 0327_runtime_app_gc_health_probes.sql
-- H02 F5: runtime-app orphan/TTL GC ledger + singleton lease state, app health
-- auto-probe history and per-deployment threshold/lease state.
--
-- Every table and index is created conditionally so a restored volume that
-- kept the DDL can re-run this migration safely. The GC state singleton is
-- seeded idempotently. No secret columns are stored.

CREATE TABLE IF NOT EXISTS "runtime_app_gc_runs" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "trigger" text NOT NULL,
    "status" text NOT NULL,
    "dry_run" boolean DEFAULT false NOT NULL,
    "cutoff" timestamptz,
    "processes_expired" integer DEFAULT 0 NOT NULL,
    "orphan_containers_removed" integer DEFAULT 0 NOT NULL,
    "jobs_expired" integer DEFAULT 0 NOT NULL,
    "schedule_runs_reconciled" integer DEFAULT 0 NOT NULL,
    "port_leases_expired" integer DEFAULT 0 NOT NULL,
    "tasks_expired" integer DEFAULT 0 NOT NULL,
    "storage_leases_expired" integer DEFAULT 0 NOT NULL,
    "secret_leases_expired" integer DEFAULT 0 NOT NULL,
    "events_pruned" integer DEFAULT 0 NOT NULL,
    "batches" integer DEFAULT 0 NOT NULL,
    "truncated" boolean DEFAULT false NOT NULL,
    "refusal_code" text,
    "dependency" text,
    "manual_path" text,
    "error" text,
    "details" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "actor_id" text,
    "started_at" timestamptz DEFAULT now() NOT NULL,
    "finished_at" timestamptz,
    CONSTRAINT "runtime_app_gc_runs_trigger_check"
        CHECK ("trigger" IN ('manual', 'scheduled', 'dry_run')),
    CONSTRAINT "runtime_app_gc_runs_status_check"
        CHECK ("status" IN ('running', 'succeeded', 'partial', 'failed', 'refused')),
    CONSTRAINT "runtime_app_gc_runs_counts_check"
        CHECK ("processes_expired" >= 0 AND "orphan_containers_removed" >= 0 AND "jobs_expired" >= 0 AND "schedule_runs_reconciled" >= 0 AND "port_leases_expired" >= 0 AND "tasks_expired" >= 0 AND "storage_leases_expired" >= 0 AND "secret_leases_expired" >= 0 AND "events_pruned" >= 0 AND "batches" >= 0),
    CONSTRAINT "runtime_app_gc_runs_status_finished_check"
        CHECK (("status" = 'running' AND "finished_at" IS NULL) OR ("status" <> 'running' AND "finished_at" IS NOT NULL)),
    CONSTRAINT "runtime_app_gc_runs_refused_check"
        CHECK ("status" <> 'refused' OR "refusal_code" IS NOT NULL),
    CONSTRAINT "runtime_app_gc_runs_details_check"
        CHECK (jsonb_typeof("details") = 'object')
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_gc_runs_started_idx"
    ON "runtime_app_gc_runs" ("started_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_gc_runs_status_started_idx"
    ON "runtime_app_gc_runs" ("status", "started_at" DESC);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "runtime_app_gc_state" (
    "id" text PRIMARY KEY DEFAULT 'global' NOT NULL,
    "lease_owner" text,
    "lease_expires_at" timestamptz,
    "last_run_at" timestamptz,
    "updated_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_gc_state_singleton_check"
        CHECK ("id" = 'global'),
    CONSTRAINT "runtime_app_gc_state_lease_check"
        CHECK (("lease_owner" IS NULL AND "lease_expires_at" IS NULL) OR ("lease_owner" IS NOT NULL AND "lease_expires_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_gc_state_lease_expires_idx"
    ON "runtime_app_gc_state" ("lease_expires_at");
--> statement-breakpoint
INSERT INTO "runtime_app_gc_state" ("id") VALUES ('global')
    ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "runtime_app_health_probe_runs" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "service_id" uuid NOT NULL,
    "deployment_id" text NOT NULL,
    "environment" text,
    "node_id" text,
    "target_kind" text NOT NULL,
    "probe_kind" text NOT NULL,
    "status" text NOT NULL,
    "previous_status" text,
    "transition" text NOT NULL,
    "reason" text,
    "dependency" text,
    "manual_path" text,
    "duration_ms" integer DEFAULT 0 NOT NULL,
    "checked_at" timestamptz NOT NULL,
    "slot_key" text NOT NULL,
    "report_status" text DEFAULT 'not_configured' NOT NULL,
    "report_error" text,
    "notification_status" text DEFAULT 'not_configured' NOT NULL,
    "notification_error" text,
    "details" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_health_probe_runs_target_kind_check"
        CHECK ("target_kind" IN ('deployment', 'app')),
    CONSTRAINT "runtime_app_health_probe_runs_probe_kind_check"
        CHECK ("probe_kind" IN ('node-admin', 'http')),
    CONSTRAINT "runtime_app_health_probe_runs_status_check"
        CHECK ("status" IN ('healthy', 'unhealthy', 'unknown')),
    CONSTRAINT "runtime_app_health_probe_runs_previous_status_check"
        CHECK ("previous_status" IS NULL OR "previous_status" IN ('healthy', 'unhealthy', 'unknown')),
    CONSTRAINT "runtime_app_health_probe_runs_transition_check"
        CHECK ("transition" IN ('first', 'changed', 'unchanged')),
    CONSTRAINT "runtime_app_health_probe_runs_duration_check"
        CHECK ("duration_ms" >= 0),
    CONSTRAINT "runtime_app_health_probe_runs_report_status_check"
        CHECK ("report_status" IN ('not_configured', 'reported', 'failed', 'refused')),
    CONSTRAINT "runtime_app_health_probe_runs_notification_status_check"
        CHECK ("notification_status" IN ('not_configured', 'sent', 'failed', 'refused')),
    CONSTRAINT "runtime_app_health_probe_runs_details_check"
        CHECK (jsonb_typeof("details") = 'object')
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_health_probe_runs_deployment_slot_uidx"
    ON "runtime_app_health_probe_runs" ("deployment_id", "slot_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_health_probe_runs_org_deployment_checked_idx"
    ON "runtime_app_health_probe_runs" ("organization_id", "deployment_id", "checked_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_health_probe_runs_deployment_checked_idx"
    ON "runtime_app_health_probe_runs" ("deployment_id", "checked_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_health_probe_runs_status_checked_idx"
    ON "runtime_app_health_probe_runs" ("status", "checked_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "runtime_app_health_probe_state" (
    "deployment_id" text PRIMARY KEY NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "service_id" uuid NOT NULL,
    "environment" text,
    "node_id" text,
    "target_kind" text NOT NULL,
    "status" text DEFAULT 'unknown' NOT NULL,
    "consecutive_failures" integer DEFAULT 0 NOT NULL,
    "consecutive_successes" integer DEFAULT 0 NOT NULL,
    "failure_threshold" integer DEFAULT 3 NOT NULL,
    "recovery_threshold" integer DEFAULT 2 NOT NULL,
    "last_probe_run_id" uuid,
    "last_checked_at" timestamptz,
    "last_transition_at" timestamptz,
    "lease_owner" text,
    "lease_expires_at" timestamptz,
    "revision" integer DEFAULT 1 NOT NULL,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    "updated_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_health_probe_state_target_kind_check"
        CHECK ("target_kind" IN ('deployment', 'app')),
    CONSTRAINT "runtime_app_health_probe_state_status_check"
        CHECK ("status" IN ('healthy', 'unhealthy', 'unknown')),
    CONSTRAINT "runtime_app_health_probe_state_counts_check"
        CHECK ("consecutive_failures" >= 0 AND "consecutive_successes" >= 0),
    CONSTRAINT "runtime_app_health_probe_state_thresholds_check"
        CHECK ("failure_threshold" >= 1 AND "recovery_threshold" >= 1),
    CONSTRAINT "runtime_app_health_probe_state_lease_check"
        CHECK (("lease_owner" IS NULL AND "lease_expires_at" IS NULL) OR ("lease_owner" IS NOT NULL AND "lease_expires_at" IS NOT NULL)),
    CONSTRAINT "runtime_app_health_probe_state_revision_check"
        CHECK ("revision" >= 1)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_health_probe_state_lease_expires_idx"
    ON "runtime_app_health_probe_state" ("lease_expires_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_health_probe_state_org_deployment_idx"
    ON "runtime_app_health_probe_state" ("organization_id", "deployment_id");
