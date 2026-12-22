-- 0340_runtime_app_access_log_sources.sql
-- H05 F4: app-log emit -> log-drain checkpoint/run ledger and multi-source
-- access-log source state/run ledger. Adds request_events.source. No secret
-- material is stored here. Idempotent for restored volumes.

ALTER TABLE "request_events" ADD COLUMN IF NOT EXISTS "source" text DEFAULT 'traefik' NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "request_events_source_occurred_idx"
    ON "request_events" ("source", "occurred_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "runtime_app_log_drain_state" (
    "id" text PRIMARY KEY NOT NULL,
    "cursor_received_at" timestamptz,
    "cursor_id" text,
    "lease_owner" text,
    "lease_expires_at" timestamptz,
    "last_run_at" timestamptz,
    "last_error" text,
    "updated_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_log_drain_state_cursor_check"
        CHECK (("cursor_received_at" IS NULL AND "cursor_id" IS NULL) OR ("cursor_received_at" IS NOT NULL AND "cursor_id" IS NOT NULL)),
    CONSTRAINT "runtime_app_log_drain_state_lease_check"
        CHECK (("lease_owner" IS NULL AND "lease_expires_at" IS NULL) OR ("lease_owner" IS NOT NULL AND "lease_expires_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_log_drain_state_lease_idx"
    ON "runtime_app_log_drain_state" ("lease_expires_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "runtime_app_log_drain_runs" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "status" text NOT NULL,
    "scanned" integer DEFAULT 0 NOT NULL,
    "enqueued" integer DEFAULT 0 NOT NULL,
    "batches" integer DEFAULT 0 NOT NULL,
    "refusal_code" text,
    "dependency" text,
    "manual_path" text,
    "error" text,
    "started_at" timestamptz DEFAULT now() NOT NULL,
    "finished_at" timestamptz,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_log_drain_runs_status_check"
        CHECK ("status" IN ('running', 'succeeded', 'partial', 'failed', 'refused', 'skipped')),
    CONSTRAINT "runtime_app_log_drain_runs_counts_check"
        CHECK ("scanned" >= 0 AND "enqueued" >= 0 AND "batches" >= 0),
    CONSTRAINT "runtime_app_log_drain_runs_refused_check"
        CHECK ("status" <> 'refused' OR "refusal_code" IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_log_drain_runs_started_idx"
    ON "runtime_app_log_drain_runs" ("started_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_log_drain_runs_status_started_idx"
    ON "runtime_app_log_drain_runs" ("status", "started_at" DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "runtime_access_log_source_state" (
    "source" text PRIMARY KEY NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "last_run_at" timestamptz,
    "last_success_at" timestamptz,
    "last_error" text,
    "refusal_reason" text,
    "dependency" text,
    "manual_path" text,
    "cursor" jsonb,
    "lease_owner" text,
    "lease_expires_at" timestamptz,
    "updated_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_access_log_source_state_source_check"
        CHECK ("source" IN ('traefik', 'docker', 'kubernetes', 'nomad')),
    CONSTRAINT "runtime_access_log_source_state_lease_check"
        CHECK (("lease_owner" IS NULL AND "lease_expires_at" IS NULL) OR ("lease_owner" IS NOT NULL AND "lease_expires_at" IS NOT NULL)),
    CONSTRAINT "runtime_access_log_source_state_cursor_check"
        CHECK ("cursor" IS NULL OR jsonb_typeof("cursor") = 'object')
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_access_log_source_state_lease_idx"
    ON "runtime_access_log_source_state" ("lease_expires_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "runtime_access_log_source_runs" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "source" text NOT NULL,
    "started_at" timestamptz DEFAULT now() NOT NULL,
    "finished_at" timestamptz,
    "status" text NOT NULL,
    "parsed" integer DEFAULT 0 NOT NULL,
    "persisted" integer DEFAULT 0 NOT NULL,
    "skipped" integer DEFAULT 0 NOT NULL,
    "malformed" integer DEFAULT 0 NOT NULL,
    "error" text,
    "refusal_reason" text,
    "dependency" text,
    "manual_path" text,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_access_log_source_runs_source_check"
        CHECK ("source" IN ('traefik', 'docker', 'kubernetes', 'nomad')),
    CONSTRAINT "runtime_access_log_source_runs_status_check"
        CHECK ("status" IN ('succeeded', 'partial', 'failed', 'skipped', 'refused')),
    CONSTRAINT "runtime_access_log_source_runs_counts_check"
        CHECK ("parsed" >= 0 AND "persisted" >= 0 AND "skipped" >= 0 AND "malformed" >= 0),
    CONSTRAINT "runtime_access_log_source_runs_refused_check"
        CHECK ("status" <> 'refused' OR "refusal_reason" IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_access_log_source_runs_source_started_idx"
    ON "runtime_access_log_source_runs" ("source", "started_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_access_log_source_runs_created_idx"
    ON "runtime_access_log_source_runs" ("created_at");
