-- 0339_runtime_metric_history_collectors.sql
-- H05 F3: scheduled metric-history state/run ledger and Kubernetes/Nomad log and
-- metric collector state/run ledger.
--
-- Every table and index is created conditionally so a restored volume that kept
-- the DDL can re-run this migration safely. The metric-history singleton is
-- seeded idempotently. No secret columns are stored.

CREATE TABLE IF NOT EXISTS "runtime_metric_history_state" (
    "id" text PRIMARY KEY DEFAULT 'metric-history' NOT NULL,
    "lease_owner" text,
    "lease_expires_at" timestamptz,
    "checkpoint" jsonb,
    "last_started_at" timestamptz,
    "last_finished_at" timestamptz,
    "last_success_at" timestamptz,
    "last_error" text,
    "updated_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_metric_history_state_singleton_check"
        CHECK ("id" = 'metric-history'),
    CONSTRAINT "runtime_metric_history_state_lease_check"
        CHECK (("lease_owner" IS NULL AND "lease_expires_at" IS NULL) OR ("lease_owner" IS NOT NULL AND "lease_expires_at" IS NOT NULL)),
    CONSTRAINT "runtime_metric_history_state_checkpoint_check"
        CHECK ("checkpoint" IS NULL OR jsonb_typeof("checkpoint") = 'object')
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_metric_history_state_lease_expires_idx"
    ON "runtime_metric_history_state" ("lease_expires_at");
--> statement-breakpoint
INSERT INTO "runtime_metric_history_state" ("id") VALUES ('metric-history')
    ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "runtime_metric_history_runs" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "started_at" timestamptz DEFAULT now() NOT NULL,
    "finished_at" timestamptz,
    "status" text NOT NULL,
    "samples" integer DEFAULT 0 NOT NULL,
    "rollups" integer DEFAULT 0 NOT NULL,
    "pruned_raw" integer DEFAULT 0 NOT NULL,
    "pruned_rollups" integer DEFAULT 0 NOT NULL,
    "error" text,
    "refusal_reason" text,
    "dependency" text,
    "lease_owner" text,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_metric_history_runs_status_check"
        CHECK ("status" IN ('succeeded', 'partial', 'failed', 'skipped', 'refused')),
    CONSTRAINT "runtime_metric_history_runs_counts_check"
        CHECK ("samples" >= 0 AND "rollups" >= 0 AND "pruned_raw" >= 0 AND "pruned_rollups" >= 0),
    CONSTRAINT "runtime_metric_history_runs_refused_check"
        CHECK ("status" <> 'refused' OR "refusal_reason" IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_metric_history_runs_started_idx"
    ON "runtime_metric_history_runs" ("started_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_metric_history_runs_status_started_idx"
    ON "runtime_metric_history_runs" ("status", "started_at" DESC);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "runtime_collector_state" (
    "collector_id" text PRIMARY KEY NOT NULL,
    "provider" text NOT NULL,
    "kind" text NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "lease_owner" text,
    "lease_expires_at" timestamptz,
    "cursor" jsonb,
    "checkpoint" jsonb,
    "last_started_at" timestamptz,
    "last_finished_at" timestamptz,
    "last_success_at" timestamptz,
    "last_error" text,
    "refusal_reason" text,
    "dependency" text,
    "manual_path" text,
    "updated_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_collector_state_collector_id_check"
        CHECK ("collector_id" IN ('kubernetes-logs', 'kubernetes-metrics', 'nomad-logs', 'nomad-metrics')),
    CONSTRAINT "runtime_collector_state_provider_check"
        CHECK ("provider" IN ('kubernetes', 'nomad')),
    CONSTRAINT "runtime_collector_state_kind_check"
        CHECK ("kind" IN ('logs', 'metrics')),
    CONSTRAINT "runtime_collector_state_lease_check"
        CHECK (("lease_owner" IS NULL AND "lease_expires_at" IS NULL) OR ("lease_owner" IS NOT NULL AND "lease_expires_at" IS NOT NULL)),
    CONSTRAINT "runtime_collector_state_cursor_check"
        CHECK ("cursor" IS NULL OR jsonb_typeof("cursor") = 'object'),
    CONSTRAINT "runtime_collector_state_checkpoint_check"
        CHECK ("checkpoint" IS NULL OR jsonb_typeof("checkpoint") = 'object')
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_collector_state_lease_expires_idx"
    ON "runtime_collector_state" ("lease_expires_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "runtime_collector_runs" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "collector_id" text NOT NULL,
    "provider" text NOT NULL,
    "kind" text NOT NULL,
    "started_at" timestamptz DEFAULT now() NOT NULL,
    "finished_at" timestamptz,
    "status" text NOT NULL,
    "counts" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "error" text,
    "refusal_reason" text,
    "dependency" text,
    "manual_path" text,
    "lease_owner" text,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_collector_runs_collector_id_check"
        CHECK ("collector_id" IN ('kubernetes-logs', 'kubernetes-metrics', 'nomad-logs', 'nomad-metrics')),
    CONSTRAINT "runtime_collector_runs_provider_check"
        CHECK ("provider" IN ('kubernetes', 'nomad')),
    CONSTRAINT "runtime_collector_runs_kind_check"
        CHECK ("kind" IN ('logs', 'metrics')),
    CONSTRAINT "runtime_collector_runs_status_check"
        CHECK ("status" IN ('succeeded', 'partial', 'failed', 'skipped', 'refused')),
    CONSTRAINT "runtime_collector_runs_counts_check"
        CHECK (jsonb_typeof("counts") = 'object'),
    CONSTRAINT "runtime_collector_runs_refused_check"
        CHECK ("status" <> 'refused' OR "refusal_reason" IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_collector_runs_collector_started_idx"
    ON "runtime_collector_runs" ("collector_id", "started_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_collector_runs_status_started_idx"
    ON "runtime_collector_runs" ("status", "started_at" DESC);
