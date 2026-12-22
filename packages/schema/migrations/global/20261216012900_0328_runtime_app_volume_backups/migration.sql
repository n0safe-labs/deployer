-- 0328_runtime_app_volume_backups.sql
-- H03: runtime-app volume backup artifacts, destination metadata and the
-- append-only backup/restore/delete/drill run ledger. Idempotent for restored
-- volumes. No plaintext secret, credential or artifact payload columns.

CREATE TABLE IF NOT EXISTS "runtime_app_volume_backups" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid NOT NULL,
    "environment_id" uuid NOT NULL,
    "environment" text NOT NULL,
    "service_id" uuid NOT NULL,
    "deployment_id" text NOT NULL,
    "workload_id" text NOT NULL,
    "volume_name" text NOT NULL,
    "provider" text NOT NULL,
    "destination" text DEFAULT 'local' NOT NULL,
    "status" text DEFAULT 'pending' NOT NULL,
    "size_bytes" bigint DEFAULT 0 NOT NULL,
    "checksum" text,
    "compression" text DEFAULT 'gzip' NOT NULL,
    "storage_location" text NOT NULL,
    "credential_ref" text,
    "manifest" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "error" text,
    "created_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    "deleted_at" timestamp with time zone,
    CONSTRAINT "runtime_app_volume_backups_provider_check"
        CHECK ("provider" IN ('local', 'docker', 'kubernetes', 'nomad', 's3')),
    CONSTRAINT "runtime_app_volume_backups_destination_check"
        CHECK ("destination" IN ('local', 's3')),
    CONSTRAINT "runtime_app_volume_backups_status_check"
        CHECK ("status" IN ('pending', 'running', 'ready', 'failed')),
    CONSTRAINT "runtime_app_volume_backups_size_bytes_check"
        CHECK ("size_bytes" >= 0),
    CONSTRAINT "runtime_app_volume_backups_compression_check"
        CHECK ("compression" IN ('none', 'gzip', 'zstd')),
    CONSTRAINT "runtime_app_volume_backups_manifest_check"
        CHECK (jsonb_typeof("manifest") = 'object'),
    CONSTRAINT "runtime_app_volume_backups_volume_name_check"
        CHECK (char_length("volume_name") BETWEEN 1 AND 255)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_volume_backups_org_service_deployment_created_idx"
    ON "runtime_app_volume_backups" ("organization_id", "service_id", "deployment_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_volume_backups_service_volume_idx"
    ON "runtime_app_volume_backups" ("service_id", "volume_name");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_volume_backups_status_idx"
    ON "runtime_app_volume_backups" ("status");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "runtime_app_volume_backup_runs" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "backup_id" uuid REFERENCES "runtime_app_volume_backups"("id") ON DELETE SET NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "environment_id" uuid,
    "environment" text,
    "service_id" uuid NOT NULL,
    "deployment_id" text NOT NULL,
    "workload_id" text NOT NULL,
    "volume_name" text NOT NULL,
    "kind" text NOT NULL,
    "status" text DEFAULT 'running' NOT NULL,
    "idempotency_key" text,
    "request_hash" text,
    "provider" text,
    "destination" text,
    "checksum" text,
    "error" text,
    "detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "started_at" timestamp with time zone DEFAULT now() NOT NULL,
    "finished_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_volume_backup_runs_kind_check"
        CHECK ("kind" IN ('backup', 'restore', 'delete', 'drill')),
    CONSTRAINT "runtime_app_volume_backup_runs_status_check"
        CHECK ("status" IN ('pending', 'running', 'succeeded', 'failed', 'refused')),
    CONSTRAINT "runtime_app_volume_backup_runs_detail_check"
        CHECK (jsonb_typeof("detail") = 'object')
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_volume_backup_runs_backup_idx"
    ON "runtime_app_volume_backup_runs" ("backup_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_volume_backup_runs_scope_created_idx"
    ON "runtime_app_volume_backup_runs" ("organization_id", "service_id", "deployment_id", "created_at" DESC);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_volume_backup_runs_idempotency_uidx"
    ON "runtime_app_volume_backup_runs" ("organization_id", "service_id", "deployment_id", "kind", "idempotency_key")
    WHERE "idempotency_key" IS NOT NULL;
