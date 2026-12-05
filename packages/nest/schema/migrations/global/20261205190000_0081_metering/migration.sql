-- Resource metering: immutable per-service samples and the hourly/daily buckets
-- built from them (packages/nest/schema/src/global/runtime/metering.ts).
--
-- A sample stores increments, not cumulative readings, and its unique key makes
-- a replayed collector tick a no-op. A bucket is REPLACED from its samples, so
-- an overlapping rollup or a restart cannot double-count. Retention is applied
-- after the rollup: samples/hourly 7 days, daily 90 days.

CREATE TABLE IF NOT EXISTS "metering_samples" (
    "id" bigserial PRIMARY KEY,
    "sampled_at" timestamp with time zone NOT NULL,
    "project_id" uuid NOT NULL,
    "service_id" uuid NOT NULL,
    "environment" text NOT NULL,
    "node_id" text,
    "cpu_core_seconds" numeric(24, 6) NOT NULL DEFAULT 0,
    "memory_byte_seconds" numeric(30, 0) NOT NULL DEFAULT 0,
    "network_rx_bytes" numeric(30, 0) NOT NULL DEFAULT 0,
    "network_tx_bytes" numeric(30, 0) NOT NULL DEFAULT 0,
    "block_read_bytes" numeric(30, 0) NOT NULL DEFAULT 0,
    "block_write_bytes" numeric(30, 0) NOT NULL DEFAULT 0,
    "running_replicas" integer NOT NULL DEFAULT 0,
    "host_disk_used_bytes" numeric(30, 0),
    "host_disk_total_bytes" numeric(30, 0),
    "storage_bytes" numeric(30, 0),
    "source" text NOT NULL DEFAULT 'docker'
);

CREATE UNIQUE INDEX IF NOT EXISTS "metering_samples_service_env_node_sampled_uniq"
    ON "metering_samples" ("service_id", "environment", "node_id", "sampled_at");
CREATE INDEX IF NOT EXISTS "metering_samples_project_sampled_idx"
    ON "metering_samples" ("project_id", "sampled_at");
CREATE INDEX IF NOT EXISTS "metering_samples_sampled_idx"
    ON "metering_samples" ("sampled_at");

CREATE TABLE IF NOT EXISTS "metering_rollups" (
    "id" bigserial PRIMARY KEY,
    "resolution" text NOT NULL,
    "bucket_start" timestamp with time zone NOT NULL,
    "bucket_end" timestamp with time zone NOT NULL,
    "project_id" uuid NOT NULL,
    "service_id" uuid NOT NULL,
    "environment" text NOT NULL,
    "cpu_core_seconds" numeric(24, 6) NOT NULL DEFAULT 0,
    "memory_byte_seconds" numeric(30, 0) NOT NULL DEFAULT 0,
    "network_rx_bytes" numeric(30, 0) NOT NULL DEFAULT 0,
    "network_tx_bytes" numeric(30, 0) NOT NULL DEFAULT 0,
    "block_read_bytes" numeric(30, 0) NOT NULL DEFAULT 0,
    "block_write_bytes" numeric(30, 0) NOT NULL DEFAULT 0,
    "running_replicas_max" integer NOT NULL DEFAULT 0,
    "sample_count" integer NOT NULL DEFAULT 0,
    "storage_bytes_max" numeric(30, 0),
    "host_disk_used_bytes_max" numeric(30, 0),
    "host_disk_total_bytes_max" numeric(30, 0),
    "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "metering_rollups_bucket_uniq"
    ON "metering_rollups" ("resolution", "service_id", "environment", "bucket_start");
CREATE INDEX IF NOT EXISTS "metering_rollups_project_resolution_bucket_idx"
    ON "metering_rollups" ("project_id", "resolution", "bucket_start");
CREATE INDEX IF NOT EXISTS "metering_rollups_bucket_idx"
    ON "metering_rollups" ("resolution", "bucket_start");
