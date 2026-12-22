-- 0357_runtime_log_retention.sql
-- H08 F5: tenant-scoped runtime-log retention policies, enforcement run ledger and
-- per-scope lease/checkpoint state. Idempotent for restored volumes.

CREATE TABLE IF NOT EXISTS "runtime_log_retention_policies" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "service_id" uuid,
    "scope_key" text NOT NULL,
    "name" text DEFAULT '' NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "retention_days" integer,
    "max_bytes" bigint,
    "max_entries" bigint,
    "archive_before_delete" boolean DEFAULT false NOT NULL,
    "row_version" integer DEFAULT 1 NOT NULL,
    "created_by" text NOT NULL,
    "updated_by" text NOT NULL,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    "updated_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_log_retention_policies_scope_key_check"
        CHECK ("scope_key" = "organization_id" || '|' || COALESCE("project_id"::text, '') || '|' || COALESCE("service_id"::text, '')),
    CONSTRAINT "runtime_log_retention_policies_retention_days_check"
        CHECK ("retention_days" IS NULL OR ("retention_days" >= 1 AND "retention_days" <= 3650)),
    CONSTRAINT "runtime_log_retention_policies_max_bytes_check"
        CHECK ("max_bytes" IS NULL OR ("max_bytes" >= 1 AND "max_bytes" <= 9007199254740991)),
    CONSTRAINT "runtime_log_retention_policies_max_entries_check"
        CHECK ("max_entries" IS NULL OR ("max_entries" >= 1 AND "max_entries" <= 9007199254740991)),
    CONSTRAINT "runtime_log_retention_policies_limits_required_check"
        CHECK ("retention_days" IS NOT NULL OR "max_bytes" IS NOT NULL OR "max_entries" IS NOT NULL),
    CONSTRAINT "runtime_log_retention_policies_row_version_check"
        CHECK ("row_version" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "runtime_log_retention_policies_scope_key_uidx"
    ON "runtime_log_retention_policies" ("scope_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_log_retention_policies_org_updated_idx"
    ON "runtime_log_retention_policies" ("organization_id", "updated_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "runtime_log_retention_runs" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "policy_id" uuid,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "service_id" uuid,
    "scope_key" text NOT NULL,
    "trigger" text NOT NULL,
    "status" text NOT NULL,
    "dry_run" boolean DEFAULT false NOT NULL,
    "cutoff" timestamptz,
    "eligible" bigint DEFAULT 0 NOT NULL,
    "eligible_bytes" bigint DEFAULT 0 NOT NULL,
    "deleted" bigint DEFAULT 0 NOT NULL,
    "archived" bigint DEFAULT 0 NOT NULL,
    "batches" integer DEFAULT 0 NOT NULL,
    "checkpoint" jsonb,
    "error" text,
    "refusal_code" text,
    "dependency" text,
    "not_checked" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "actor_id" text,
    "started_at" timestamptz DEFAULT now() NOT NULL,
    "finished_at" timestamptz,
    CONSTRAINT "runtime_log_retention_runs_trigger_check"
        CHECK ("trigger" IN ('manual', 'scheduled', 'dry_run')),
    CONSTRAINT "runtime_log_retention_runs_status_check"
        CHECK ("status" IN ('running', 'succeeded', 'partial', 'failed', 'refused')),
    CONSTRAINT "runtime_log_retention_runs_scope_key_check"
        CHECK ("scope_key" = "organization_id" || '|' || COALESCE("project_id"::text, '') || '|' || COALESCE("service_id"::text, '')),
    CONSTRAINT "runtime_log_retention_runs_counts_check"
        CHECK ("eligible" >= 0 AND "eligible_bytes" >= 0 AND "deleted" >= 0 AND "archived" >= 0 AND "batches" >= 0),
    CONSTRAINT "runtime_log_retention_runs_not_checked_array_check"
        CHECK (jsonb_typeof("not_checked") = 'array'),
    CONSTRAINT "runtime_log_retention_runs_policy_id_runtime_log_retention_policies_id_fk"
        FOREIGN KEY ("policy_id") REFERENCES "runtime_log_retention_policies"("id") ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_log_retention_runs_org_started_idx"
    ON "runtime_log_retention_runs" ("organization_id", "started_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_log_retention_runs_policy_started_idx"
    ON "runtime_log_retention_runs" ("policy_id", "started_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_log_retention_runs_scope_started_idx"
    ON "runtime_log_retention_runs" ("scope_key", "started_at" DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "runtime_log_retention_state" (
    "scope_key" text PRIMARY KEY NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "service_id" uuid,
    "lease_owner" text,
    "lease_expires_at" timestamptz,
    "cursor_occurred_at" timestamptz,
    "cursor_id" uuid,
    "updated_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_log_retention_state_scope_key_check"
        CHECK ("scope_key" = "organization_id" || '|' || COALESCE("project_id"::text, '') || '|' || COALESCE("service_id"::text, '')),
    CONSTRAINT "runtime_log_retention_state_lease_check"
        CHECK (("lease_owner" IS NULL AND "lease_expires_at" IS NULL) OR ("lease_owner" IS NOT NULL AND "lease_expires_at" IS NOT NULL)),
    CONSTRAINT "runtime_log_retention_state_cursor_check"
        CHECK (("cursor_occurred_at" IS NULL AND "cursor_id" IS NULL) OR ("cursor_occurred_at" IS NOT NULL AND "cursor_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_log_retention_state_lease_expires_idx"
    ON "runtime_log_retention_state" ("lease_expires_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_log_retention_state_org_idx"
    ON "runtime_log_retention_state" ("organization_id");
