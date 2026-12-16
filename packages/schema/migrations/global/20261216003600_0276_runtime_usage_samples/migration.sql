-- 0276_runtime_usage_samples.sql
-- G02: per-service runtime usage samples for the usage/metering view.
--
-- One row is a deduplicated sample keyed by `sample_key`; a replayed collector
-- tick upserts the same key instead of double-counting. Counters are
-- non-negative so a corrupt or wrapped node counter fails at the boundary.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- Table, constraints and indexes are created conditionally so a restored
-- volume that kept the DDL but lost the migration journal can re-run this
-- safely.

CREATE TABLE IF NOT EXISTS "runtime_usage_samples" (
    "id" bigserial PRIMARY KEY,
    "sample_key" text NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "service_id" uuid NOT NULL,
    "deployment_id" text NOT NULL,
    "environment" text NOT NULL,
    "node_id" text,
    "bucket_start" timestamp with time zone NOT NULL,
    "procedure" text DEFAULT '' NOT NULL,
    "requests" integer DEFAULT 0 NOT NULL,
    "mutations" integer DEFAULT 0 NOT NULL,
    "stream_opens" integer DEFAULT 0 NOT NULL,
    "rate_limit_refusals" integer DEFAULT 0 NOT NULL,
    "bytes_in" bigint DEFAULT 0 NOT NULL,
    "bytes_out" bigint DEFAULT 0 NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_usage_samples_requests_check"
        CHECK ("requests" >= 0),
    CONSTRAINT "runtime_usage_samples_mutations_check"
        CHECK ("mutations" >= 0),
    CONSTRAINT "runtime_usage_samples_stream_opens_check"
        CHECK ("stream_opens" >= 0),
    CONSTRAINT "runtime_usage_samples_rate_limit_refusals_check"
        CHECK ("rate_limit_refusals" >= 0),
    CONSTRAINT "runtime_usage_samples_bytes_in_check"
        CHECK ("bytes_in" >= 0),
    CONSTRAINT "runtime_usage_samples_bytes_out_check"
        CHECK ("bytes_out" >= 0)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "runtime_usage_samples_sample_key_uidx"
    ON "runtime_usage_samples" ("sample_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_usage_samples_org_bucket_idx"
    ON "runtime_usage_samples" ("organization_id", "bucket_start" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_usage_samples_service_deployment_bucket_idx"
    ON "runtime_usage_samples" ("service_id", "deployment_id", "bucket_start" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_usage_samples_deployment_bucket_idx"
    ON "runtime_usage_samples" ("deployment_id", "bucket_start" DESC);
