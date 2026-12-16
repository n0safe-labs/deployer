-- 0299_release_workflow_controls.sql
-- G07 feature 2: persisted deployment retry-policy catalogue.
--
-- ── WHY A TABLE ─────────────────────────────────────────────────────────────
-- The queue applied two hardcoded policies (`deploy-default`,
-- `health-check-monitor`) and there was no durable place for an operator to
-- change them. This table is the single store the enqueue path and worker fail
-- path read, so the policy shown in the queue screen is the policy enforced.
--
-- ── WHY REVISION ────────────────────────────────────────────────────────────
-- Two operators editing one retry policy during an incident is normal. A write
-- names the revision it read; a stale write is refused with a conflict rather
-- than silently overwriting the other operator's change.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- The table is created conditionally and the two default rows are inserted with
-- ON CONFLICT DO NOTHING, so a restored volume that still has the DDL but lost
-- the migration journal can re-run this safely without resetting operator edits.

CREATE TABLE IF NOT EXISTS "deployment_retry_policies" (
    "id" text PRIMARY KEY NOT NULL,
    "label" text NOT NULL,
    "job_type" text,
    "node_type" text,
    "task_type" text,
    "max_attempts" integer NOT NULL,
    "strategy" text DEFAULT 'exponential_jitter' NOT NULL,
    "initial_backoff_ms" integer NOT NULL,
    "max_backoff_ms" integer NOT NULL,
    "multiplier" double precision DEFAULT 2 NOT NULL,
    "jitter_ratio" double precision DEFAULT 0.2 NOT NULL,
    "retryable_error_codes" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "non_retryable_error_codes" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "metadata" jsonb,
    "revision" integer DEFAULT 1 NOT NULL,
    "updated_by" text,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "deployment_retry_policies_max_attempts_check"
        CHECK ("max_attempts" >= 1 AND "max_attempts" <= 20),
    CONSTRAINT "deployment_retry_policies_backoff_check"
        CHECK ("initial_backoff_ms" >= 0 AND "max_backoff_ms" >= 0),
    CONSTRAINT "deployment_retry_policies_jitter_ratio_check"
        CHECK ("jitter_ratio" >= 0 AND "jitter_ratio" <= 1),
    CONSTRAINT "deployment_retry_policies_revision_check"
        CHECK ("revision" >= 1)
);
--> statement-breakpoint

INSERT INTO "deployment_retry_policies" (
    "id",
    "label",
    "job_type",
    "node_type",
    "task_type",
    "max_attempts",
    "strategy",
    "initial_backoff_ms",
    "max_backoff_ms",
    "multiplier",
    "jitter_ratio",
    "retryable_error_codes",
    "non_retryable_error_codes",
    "enabled",
    "metadata",
    "revision",
    "updated_by"
)
VALUES
    (
        'deploy-default',
        'Default deploy execution retry',
        'deploy',
        NULL,
        'execute',
        5,
        'exponential_jitter',
        1000,
        60000,
        2,
        0.2,
        '["NETWORK", "TIMEOUT", "RATE_LIMIT"]'::jsonb,
        '["VALIDATION", "PERMISSION_DENIED"]'::jsonb,
        true,
        NULL,
        1,
        NULL
    ),
    (
        'health-check-monitor',
        'Health check monitor retry',
        NULL,
        'health',
        'monitor',
        6,
        'linear',
        2000,
        20000,
        1,
        0,
        '["HEALTH_UNSTABLE", "HEALTH_TIMEOUT"]'::jsonb,
        '["IMAGE_MISSING"]'::jsonb,
        true,
        NULL,
        1,
        NULL
    )
ON CONFLICT ("id") DO NOTHING;
