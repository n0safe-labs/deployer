-- 0337_runtime_app_sidecars_public_ports.sql
-- H04 F5: persisted dynamic sidecars and public child port publications.
-- Publications reference runtime_port_leases for the actual node port lease and
-- record ingress exposure/refusal/revocation state. No secret material is
-- stored here. Idempotent for restored volumes.

CREATE TABLE IF NOT EXISTS "runtime_app_sidecars" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "environment_id" uuid,
    "environment" text,
    "service_id" uuid NOT NULL,
    "deployment_id" text NOT NULL,
    "workload_id" text NOT NULL,
    "node_id" text NOT NULL,
    "parent_process_id" uuid REFERENCES "runtime_app_processes"("id") ON DELETE SET NULL,
    "name" text NOT NULL,
    "image" text NOT NULL,
    "image_digest" text NOT NULL,
    "command" jsonb NOT NULL,
    "spec" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "ownership_labels" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "status" text DEFAULT 'starting' NOT NULL,
    "container_id" text,
    "exit_code" integer,
    "restart_count" integer DEFAULT 0 NOT NULL,
    "pids_limit" integer NOT NULL,
    "memory_bytes" bigint NOT NULL,
    "nano_cpus" bigint NOT NULL,
    "disk_bytes" bigint NOT NULL,
    "expires_at" timestamp with time zone,
    "stopped_at" timestamp with time zone,
    "removed_at" timestamp with time zone,
    "last_error" text,
    "created_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_sidecars_status_check"
        CHECK ("status" IN ('starting', 'running', 'stopped', 'failed', 'removed')),
    CONSTRAINT "runtime_app_sidecars_name_check"
        CHECK (char_length("name") BETWEEN 1 AND 128),
    CONSTRAINT "runtime_app_sidecars_command_check"
        CHECK (jsonb_typeof("command") = 'array'),
    CONSTRAINT "runtime_app_sidecars_spec_check"
        CHECK (jsonb_typeof("spec") = 'object'),
    CONSTRAINT "runtime_app_sidecars_ownership_labels_check"
        CHECK (jsonb_typeof("ownership_labels") = 'object'),
    CONSTRAINT "runtime_app_sidecars_restart_count_check"
        CHECK ("restart_count" >= 0),
    CONSTRAINT "runtime_app_sidecars_pids_limit_check"
        CHECK ("pids_limit" > 0),
    CONSTRAINT "runtime_app_sidecars_memory_bytes_check"
        CHECK ("memory_bytes" > 0),
    CONSTRAINT "runtime_app_sidecars_nano_cpus_check"
        CHECK ("nano_cpus" > 0),
    CONSTRAINT "runtime_app_sidecars_disk_bytes_check"
        CHECK ("disk_bytes" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_sidecars_scope_name_uidx"
    ON "runtime_app_sidecars" ("organization_id", "service_id", "deployment_id", "workload_id", "name");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_sidecars_scope_status_idx"
    ON "runtime_app_sidecars" ("organization_id", "service_id", "deployment_id", "workload_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_sidecars_expires_idx"
    ON "runtime_app_sidecars" ("status", "expires_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_sidecars_container_idx"
    ON "runtime_app_sidecars" ("container_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_sidecars_parent_process_idx"
    ON "runtime_app_sidecars" ("parent_process_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "runtime_app_port_publications" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "environment_id" uuid,
    "environment" text,
    "service_id" uuid NOT NULL,
    "deployment_id" text NOT NULL,
    "workload_id" text NOT NULL,
    "node_id" text NOT NULL,
    "port_lease_id" uuid NOT NULL REFERENCES "runtime_port_leases"("id") ON DELETE CASCADE,
    "process_id" uuid,
    "sidecar_id" uuid REFERENCES "runtime_app_sidecars"("id") ON DELETE SET NULL,
    "target_port" integer NOT NULL,
    "protocol" text NOT NULL,
    "public_host" text,
    "public_port" integer NOT NULL,
    "public_url" text,
    "status" text DEFAULT 'allocated' NOT NULL,
    "ingress_provider" text,
    "ingress_route_id" uuid,
    "ingress_route_name" text,
    "refusal_code" text,
    "dependency" text,
    "manual_path" text,
    "route_revoked_at" timestamp with time zone,
    "revoke_refusal_code" text,
    "revoke_dependency" text,
    "revoke_manual_path" text,
    "expires_at" timestamp with time zone,
    "released_at" timestamp with time zone,
    "idempotency_key" text,
    "request_fingerprint" text,
    "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_port_publications_status_check"
        CHECK ("status" IN ('allocated', 'exposed', 'refused', 'released', 'expired')),
    CONSTRAINT "runtime_app_port_publications_protocol_check"
        CHECK ("protocol" IN ('tcp', 'udp')),
    CONSTRAINT "runtime_app_port_publications_target_port_check"
        CHECK ("target_port" BETWEEN 1 AND 65535),
    CONSTRAINT "runtime_app_port_publications_public_port_check"
        CHECK ("public_port" BETWEEN 1 AND 65535),
    CONSTRAINT "runtime_app_port_publications_metadata_check"
        CHECK (jsonb_typeof("metadata") = 'object'),
    CONSTRAINT "runtime_app_port_publications_refusal_check"
        CHECK ("status" <> 'refused' OR "refusal_code" IS NOT NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_port_publications_active_port_uidx"
    ON "runtime_app_port_publications" ("node_id", "public_port", "protocol")
    WHERE "status" IN ('allocated', 'exposed', 'refused');
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_port_publications_idempotency_uidx"
    ON "runtime_app_port_publications" ("organization_id", "service_id", "deployment_id", "workload_id", "idempotency_key")
    WHERE "idempotency_key" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_port_publications_scope_status_idx"
    ON "runtime_app_port_publications" ("organization_id", "service_id", "deployment_id", "workload_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_port_publications_lease_idx"
    ON "runtime_app_port_publications" ("port_lease_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_port_publications_expires_idx"
    ON "runtime_app_port_publications" ("status", "expires_at");
