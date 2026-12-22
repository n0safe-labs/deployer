-- 0332_runtime_app_native_volume_snapshots.sql
-- H03: native Kubernetes/Nomad volume snapshot/restore/delete/status operation
-- ledger. Idempotent for restored volumes. No secret, token or artifact payload
-- columns beyond reference labels.

CREATE TABLE IF NOT EXISTS "runtime_app_volume_snapshot_operations" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid NOT NULL,
    "environment_id" uuid NOT NULL,
    "environment" text NOT NULL,
    "service_id" uuid NOT NULL,
    "deployment_id" text NOT NULL,
    "workload_id" text NOT NULL,
    "provider" text NOT NULL,
    "volume_name" text NOT NULL,
    "kind" text NOT NULL,
    "status" text DEFAULT 'pending' NOT NULL,
    "external_namespace" text,
    "external_name" text,
    "external_uid" text,
    "external_resource_version" text,
    "snapshot_class" text,
    "artifact_ref" text,
    "restore_target_volume" text,
    "idempotency_key" text,
    "request_hash" text,
    "size_bytes" bigint DEFAULT 0 NOT NULL,
    "checksum" text,
    "refusal_code" text,
    "dependency" text,
    "manual_path" text,
    "error" text,
    "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "started_at" timestamp with time zone DEFAULT now() NOT NULL,
    "finished_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_volume_snapshot_operations_provider_check"
        CHECK ("provider" IN ('kubernetes', 'nomad')),
    CONSTRAINT "runtime_app_volume_snapshot_operations_kind_check"
        CHECK ("kind" IN ('backup', 'restore', 'delete', 'status')),
    CONSTRAINT "runtime_app_volume_snapshot_operations_status_check"
        CHECK ("status" IN ('pending', 'running', 'ready', 'failed', 'refused')),
    CONSTRAINT "runtime_app_volume_snapshot_operations_size_bytes_check"
        CHECK ("size_bytes" >= 0),
    CONSTRAINT "runtime_app_volume_snapshot_operations_volume_name_check"
        CHECK (char_length("volume_name") BETWEEN 1 AND 255),
    CONSTRAINT "runtime_app_volume_snapshot_operations_metadata_check"
        CHECK (jsonb_typeof("metadata") = 'object')
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_volume_snapshot_operations_idempotency_uidx"
    ON "runtime_app_volume_snapshot_operations" ("organization_id", "service_id", "deployment_id", "kind", "idempotency_key")
    WHERE "idempotency_key" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_volume_snapshot_operations_org_service_volume_idx"
    ON "runtime_app_volume_snapshot_operations" ("organization_id", "service_id", "volume_name");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_volume_snapshot_operations_provider_name_idx"
    ON "runtime_app_volume_snapshot_operations" ("provider", "external_name");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_volume_snapshot_operations_status_created_idx"
    ON "runtime_app_volume_snapshot_operations" ("status", "created_at");
