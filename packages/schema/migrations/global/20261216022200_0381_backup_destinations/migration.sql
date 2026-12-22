-- 0381_backup_destinations.sql
-- I03 feature 4: managed backup destinations with sealed credentials and the
-- platform backup schedule's destination binding.
--
-- Idempotent on purpose: a restored volume that kept the DDL but lost the
-- migration journal re-runs every statement safely.
--
-- ── SECRETS ───────────────────────────────────────────────────────────────────
-- "credentials_sealed" is written and read through the schema's encryptedText
-- codec, so the column at rest is ciphertext. No read model selects it: list/get/
-- update answers expose "has_credential" only (the repository derives it with
-- credentials_sealed IS NOT NULL). Only the internal credential reader opens it
-- immediately before a connection test or schedule upload.
--
-- ── TENANT SCOPE ──────────────────────────────────────────────────────────────
-- organization_id is the plain-text tenant key used by every repository query.
-- Destination names are unique per organization. Another tenant's destination is
-- hidden as 404.

CREATE TABLE IF NOT EXISTS "backup_destinations" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "name" text NOT NULL,
    "kind" text NOT NULL,
    "endpoint" text,
    "region" text,
    "bucket" text,
    "prefix" text,
    "force_path_style" boolean DEFAULT false NOT NULL,
    "access_key_id" text,
    "mount_path" text,
    "host" text,
    "port" integer,
    "username" text,
    "remote_path" text,
    "options" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "credentials_sealed" text,
    "status" text DEFAULT 'untested' NOT NULL,
    "last_tested_at" timestamp with time zone,
    "last_test_result" text,
    "last_test_reason" text,
    "created_by" text,
    "updated_by" text,
    "row_version" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "backup_destinations_kind_check" CHECK ("kind" IN ('s3', 'r2', 'b2', 'minio', 'nfs', 'sftp')),
    CONSTRAINT "backup_destinations_status_check" CHECK ("status" IN ('untested', 'ok', 'failed')),
    CONSTRAINT "backup_destinations_last_test_result_check" CHECK ("last_test_result" IS NULL OR "last_test_result" IN ('ok', 'failed')),
    CONSTRAINT "backup_destinations_status_result_check" CHECK (
        ("status" = 'untested' AND "last_test_result" IS NULL)
        OR ("status" = 'ok' AND "last_test_result" = 'ok')
        OR ("status" = 'failed' AND "last_test_result" = 'failed')
    ),
    CONSTRAINT "backup_destinations_name_check" CHECK (char_length("name") BETWEEN 1 AND 120),
    CONSTRAINT "backup_destinations_endpoint_check" CHECK ("endpoint" IS NULL OR char_length("endpoint") BETWEEN 1 AND 2048),
    CONSTRAINT "backup_destinations_bucket_check" CHECK ("bucket" IS NULL OR char_length("bucket") BETWEEN 1 AND 255),
    CONSTRAINT "backup_destinations_prefix_check" CHECK ("prefix" IS NULL OR char_length("prefix") <= 1024),
    CONSTRAINT "backup_destinations_port_check" CHECK ("port" IS NULL OR ("port" BETWEEN 1 AND 65535)),
    CONSTRAINT "backup_destinations_options_object_check" CHECK (jsonb_typeof("options") = 'object' AND octet_length("options"::text) <= 8192),
    CONSTRAINT "backup_destinations_last_test_reason_check" CHECK ("last_test_reason" IS NULL OR char_length("last_test_reason") <= 1024),
    CONSTRAINT "backup_destinations_row_version_check" CHECK ("row_version" >= 1)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "backup_destinations_org_name_uidx"
    ON "backup_destinations" ("organization_id", "name");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "backup_destinations_org_kind_status_idx"
    ON "backup_destinations" ("organization_id", "kind", "status");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "backup_schedule_destination_bindings" (
    "schedule_id" text PRIMARY KEY DEFAULT 'default' NOT NULL,
    "organization_id" text NOT NULL,
    "destination_id" uuid,
    "updated_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "backup_schedule_destination_bindings_singleton_check" CHECK ("schedule_id" = 'default'),
    CONSTRAINT "backup_schedule_destination_bindings_destination_id_backup_destinations_id_fk"
        FOREIGN KEY ("destination_id") REFERENCES "backup_destinations"("id") ON DELETE SET NULL
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "backup_schedule_destination_bindings_org_idx"
    ON "backup_schedule_destination_bindings" ("organization_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "backup_schedule_destination_bindings_destination_idx"
    ON "backup_schedule_destination_bindings" ("destination_id");
