-- 0134_storage_buckets.sql
-- B06: managed object-storage buckets. One row per provisioned bucket; the
-- `s3` deployment storage binding references a READY row instead of silently
-- becoming a local Docker/Swarm volume.
--
-- `project_id` is nullable and has NO foreign key: the projects table belongs
-- to the project service, and a null project means a platform/global bucket.
--
-- `secret_access_key_sealed` is `text` here because `encryptedText` is a
-- Drizzle CUSTOM TYPE (the physical column is text). The codec seals on write
-- and opens only in the internal credential read; no response carries it.
--
-- `revoked_access_key_ids` is the rotation ledger: a replaced access key id is
-- recorded here so a stale credential can be recognised as revoked even when
-- the backend (MinIO temporary credentials) expires it on its own schedule.
CREATE TABLE IF NOT EXISTS "storage_buckets" (
    "id"                        uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "project_id"                uuid,
    "name"                      text NOT NULL,
    "backend"                   text NOT NULL,
    "endpoint"                  text NOT NULL,
    "region"                    text NOT NULL,
    "bucket_name"               text NOT NULL,
    "prefix"                    text,
    "force_path_style"          boolean DEFAULT true NOT NULL,
    "access_key_id"             text NOT NULL,
    "secret_access_key_sealed"  text NOT NULL,
    "revoked_access_key_ids"    jsonb DEFAULT '[]'::jsonb NOT NULL,
    "status"                    text NOT NULL,
    "cors"                      jsonb,
    "lifecycle"                 jsonb,
    "retention_days"            integer,
    "size_bytes"                bigint DEFAULT 0 NOT NULL,
    "object_count"              bigint DEFAULT 0 NOT NULL,
    "last_measured_at"          timestamp with time zone,
    "last_error"                text,
    "created_at"                timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at"                timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "storage_buckets_backend_check"
        CHECK ("backend" IN ('minio', 'external-s3')),
    CONSTRAINT "storage_buckets_status_check"
        CHECK ("status" IN ('provisioning', 'ready', 'degraded', 'failed', 'deleting')),
    CONSTRAINT "storage_buckets_retention_days_check"
        CHECK ("retention_days" IS NULL OR "retention_days" > 0)
);

-- The platform-facing name is unique: a deployment may reference it unambiguously.
CREATE UNIQUE INDEX IF NOT EXISTS "storage_buckets_name_key"
    ON "storage_buckets" ("name");

-- The bucket list is scoped by project and status.
CREATE INDEX IF NOT EXISTS "storage_buckets_project_status_idx"
    ON "storage_buckets" ("project_id", "status");
