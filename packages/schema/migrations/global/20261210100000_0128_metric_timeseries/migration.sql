-- 0128_metric_timeseries.sql
-- Platform infrastructure telemetry: raw metric samples and the rollup buckets
-- built from them.
--
-- These are PLATFORM rows, not tenant rows: there is no `organization_id` and no
-- tenant column, because a node or host metric belongs to the deployment, not to
-- a customer. `service_id` is the only scope a series carries.
--
-- Raw samples are SHORT-retention facts; rollups are longer-lived buckets
-- recomputed from them. Deleting old rows is a SWEEP, not a partition: both
-- tables are ordinary heap tables, retention is a bounded DELETE on
-- `observed_at` / `bucket_start`, and an index exists for exactly that scan.
--
-- An empty range is UNKNOWN, never zero. A query that finds no sample or bucket
-- must report "no data"; a synthesized 0 is indistinguishable from a real
-- measured 0 and would alert on a metric nobody collected.
--
-- `series_key` is a stable hash of (source, service, metric, labels) computed by
-- the writer. The table never parses `labels` to build or compare a key, so two
-- writers that serialize the same labels differently cannot split one series.
--
-- `metric_ingest_state` is the sampler's own heartbeat, NOT a metric. A stale
-- `last_success_at` means the sampler is DOWN, not that a series has no data.
-- Its lease keeps at most one BFF replica collecting.

CREATE TABLE IF NOT EXISTS "metric_samples" (
    "id" bigserial PRIMARY KEY,
    "series_key" text NOT NULL,
    "source" text NOT NULL,
    "service_id" uuid,
    "metric" text NOT NULL,
    "kind" text NOT NULL,
    "value" double precision NOT NULL,
    "labels" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "observed_at" timestamp with time zone NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "metric_samples_source_check"
        CHECK ("source" IN ('docker', 'system', 'service')),
    CONSTRAINT "metric_samples_kind_check"
        CHECK ("kind" IN ('gauge', 'counter')),
    CONSTRAINT "metric_samples_service_id_services_id_fk"
        FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE cascade
);
--> statement-breakpoint

-- A replayed scrape is a no-op, not a second point for the same series.
CREATE UNIQUE INDEX IF NOT EXISTS "metric_samples_series_observed_uniq"
    ON "metric_samples" ("series_key", "observed_at");
--> statement-breakpoint

-- The history read: one metric across a window.
CREATE INDEX IF NOT EXISTS "metric_samples_metric_observed_idx"
    ON "metric_samples" ("metric", "observed_at");
--> statement-breakpoint

-- The service page: one service's recent samples in time order.
CREATE INDEX IF NOT EXISTS "metric_samples_service_observed_idx"
    ON "metric_samples" ("service_id", "observed_at");
--> statement-breakpoint

-- Retention: the oldest rows are the ones deleted.
CREATE INDEX IF NOT EXISTS "metric_samples_observed_idx"
    ON "metric_samples" ("observed_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "metric_rollups" (
    "id" bigserial PRIMARY KEY,
    "series_key" text NOT NULL,
    "source" text NOT NULL,
    "service_id" uuid,
    "metric" text NOT NULL,
    "kind" text NOT NULL,
    "bucket_seconds" integer NOT NULL,
    "bucket_start" timestamp with time zone NOT NULL,
    "min_value" double precision NOT NULL,
    "max_value" double precision NOT NULL,
    "avg_value" double precision NOT NULL,
    "sum_value" double precision NOT NULL,
    "samples" integer NOT NULL,
    "labels" jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT "metric_rollups_source_check"
        CHECK ("source" IN ('docker', 'system', 'service')),
    CONSTRAINT "metric_rollups_kind_check"
        CHECK ("kind" IN ('gauge', 'counter')),
    CONSTRAINT "metric_rollups_bucket_seconds_check"
        CHECK ("bucket_seconds" > 0),
    CONSTRAINT "metric_rollups_service_id_services_id_fk"
        FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE cascade
);
--> statement-breakpoint

-- A recomputed bucket REPLACES its row instead of adding a second one.
CREATE UNIQUE INDEX IF NOT EXISTS "metric_rollups_series_bucket_uniq"
    ON "metric_rollups" ("series_key", "bucket_seconds", "bucket_start");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "metric_rollups_metric_bucket_idx"
    ON "metric_rollups" ("metric", "bucket_seconds", "bucket_start");
--> statement-breakpoint

-- Retention: the oldest buckets are the ones deleted.
CREATE INDEX IF NOT EXISTS "metric_rollups_bucket_idx"
    ON "metric_rollups" ("bucket_start");
--> statement-breakpoint

-- The sampler's heartbeat/lease. One row, written by the collector; the first
-- tick updates it rather than inserting.
CREATE TABLE IF NOT EXISTS "metric_ingest_state" (
    "id" text PRIMARY KEY DEFAULT 'default' NOT NULL,
    "last_started_at" timestamp with time zone,
    "last_finished_at" timestamp with time zone,
    "last_success_at" timestamp with time zone,
    "last_error" text,
    "sampled_containers" integer DEFAULT 0 NOT NULL,
    "written_samples" integer DEFAULT 0 NOT NULL,
    "lease_owner" text,
    "lease_expires_at" timestamp with time zone,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

INSERT INTO "metric_ingest_state" ("id") VALUES ('default')
    ON CONFLICT DO NOTHING;
