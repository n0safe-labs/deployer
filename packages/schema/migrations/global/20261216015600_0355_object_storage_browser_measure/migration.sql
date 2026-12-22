-- 0355_object_storage_browser_measure.sql
-- H08: persisted measure-all sweeps and the singleton lease that serialises
-- concurrent sweeps. A run row is written before the sweep and finished with
-- its honest outcome (`succeeded`, `partial` or `failed`); per-bucket failures
-- live in `failed`. The state row holds one lease owner and expiry so a second
-- concurrent sweep is refused with a typed conflict while a stale lease can be
-- taken over after expiry.
-- Idempotent: a restored volume that kept the DDL but lost the migration journal re-runs safely.

CREATE TABLE IF NOT EXISTS "storage_bucket_measure_runs" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "trigger" text DEFAULT 'manual' NOT NULL,
    "status" text DEFAULT 'running' NOT NULL,
    "measured" integer DEFAULT 0 NOT NULL,
    "failed" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "truncated" boolean DEFAULT false NOT NULL,
    "error" text,
    "actor_id" text,
    "started_at" timestamp with time zone DEFAULT now() NOT NULL,
    "finished_at" timestamp with time zone,
    CONSTRAINT "storage_bucket_measure_runs_trigger_check" CHECK ("trigger" IN ('manual', 'scheduled')),
    CONSTRAINT "storage_bucket_measure_runs_status_check" CHECK ("status" IN ('running', 'succeeded', 'partial', 'failed')),
    CONSTRAINT "storage_bucket_measure_runs_measured_check" CHECK ("measured" >= 0),
    CONSTRAINT "storage_bucket_measure_runs_failed_array_check" CHECK (jsonb_typeof("failed") = 'array'),
    CONSTRAINT "storage_bucket_measure_runs_outcome_check" CHECK ((
        ("status" = 'running' AND "finished_at" IS NULL)
        OR ("status" IN ('succeeded', 'partial', 'failed') AND "finished_at" IS NOT NULL)
    ))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "storage_bucket_measure_runs_started_idx" ON "storage_bucket_measure_runs" ("started_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "storage_bucket_measure_runs_status_started_idx" ON "storage_bucket_measure_runs" ("status", "started_at" DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "storage_bucket_measure_state" (
    "id" text PRIMARY KEY DEFAULT 'global' NOT NULL,
    "lease_owner" text,
    "lease_expires_at" timestamp with time zone,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "storage_bucket_measure_state_singleton_check" CHECK ("id" = 'global'),
    CONSTRAINT "storage_bucket_measure_state_lease_check" CHECK (("lease_owner" IS NULL) = ("lease_expires_at" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "storage_buckets" ADD COLUMN IF NOT EXISTS "last_measure_truncated" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "storage_bucket_usage_samples" ADD COLUMN IF NOT EXISTS "truncated" boolean DEFAULT false NOT NULL;
