-- 0136_storage_bucket_usage_samples.sql
-- B06: the metering history for a managed bucket. The current totals also live
-- on `storage_buckets`; these rows are what a usage-over-time chart reads.
--
-- The cascade is intentional: a bucket row is removed only after the backend
-- bucket is gone, and its measurements have no meaning without it.
CREATE TABLE IF NOT EXISTS "storage_bucket_usage_samples" (
    "id"            uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "bucket_id"     uuid NOT NULL REFERENCES "storage_buckets" ("id") ON DELETE CASCADE,
    "measured_at"   timestamp with time zone DEFAULT now() NOT NULL,
    "size_bytes"    bigint NOT NULL,
    "object_count"  bigint NOT NULL
);

CREATE INDEX IF NOT EXISTS "storage_bucket_usage_samples_bucket_measured_idx"
    ON "storage_bucket_usage_samples" ("bucket_id", "measured_at" DESC);
