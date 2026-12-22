-- 0326_deployment_runtime_provisioning.sql
-- H02 F4: persisted Kubernetes/Nomad runtime deployment resource mappings,
-- operation idempotency/audit ledger and cluster-scoped runtime-door
-- provisioning status. No secret, kubeconfig, token or env columns.
-- Idempotent for restored volumes.

CREATE TABLE IF NOT EXISTS "deployment_runtime_resources" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "deployment_id" uuid NOT NULL,
    "service_id" uuid NOT NULL,
    "workload_id" text NOT NULL,
    "provider" text NOT NULL,
    "cluster_id" text DEFAULT '' NOT NULL,
    "namespace" text DEFAULT '' NOT NULL,
    "resource_kind" text NOT NULL,
    "resource_name" text NOT NULL,
    "external_uid" text,
    "external_generation" integer,
    "external_version" text,
    "spec_hash" text NOT NULL,
    "status" text DEFAULT 'pending' NOT NULL,
    "last_error" text,
    "refusal_code" text,
    "dependency" text,
    "manual_path" text,
    "last_synced_at" timestamp with time zone,
    "idempotency_key" text,
    "revision" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "deployment_runtime_resources_provider_check" CHECK ("provider" IN ('kubernetes', 'nomad')),
    CONSTRAINT "deployment_runtime_resources_resource_kind_check" CHECK ("resource_kind" IN ('deployment', 'job', 'service', 'network_policy', 'pod_disruption_budget', 'daemonset', 'config_map', 'nomad_job')),
    CONSTRAINT "deployment_runtime_resources_status_check" CHECK ("status" IN ('pending', 'provisioned', 'active', 'failed', 'deleted', 'unknown', 'refused')),
    CONSTRAINT "deployment_runtime_resources_spec_hash_check" CHECK ("spec_hash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "deployment_runtime_resources_resource_name_check" CHECK (char_length("resource_name") BETWEEN 1 AND 253),
    CONSTRAINT "deployment_runtime_resources_revision_check" CHECK ("revision" >= 1),
    CONSTRAINT "deployment_runtime_resources_refusal_check" CHECK ("status" NOT IN ('refused', 'failed') OR "refusal_code" IS NOT NULL),
    CONSTRAINT "deployment_runtime_resources_kubernetes_placement_check" CHECK ("provider" <> 'kubernetes' OR ("cluster_id" <> '' AND "namespace" <> '')),
    CONSTRAINT "deployment_runtime_resources_nomad_placement_check" CHECK ("provider" <> 'nomad' OR ("cluster_id" = '' AND "namespace" <> ''))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "deployment_runtime_resources_external_identity_uidx" ON "deployment_runtime_resources" ("provider", "cluster_id", "namespace", "resource_kind", "resource_name");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "deployment_runtime_resources_deployment_provider_idx" ON "deployment_runtime_resources" ("deployment_id", "provider");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "deployment_runtime_resources_org_status_idx" ON "deployment_runtime_resources" ("organization_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "deployment_runtime_resources_service_status_idx" ON "deployment_runtime_resources" ("service_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "deployment_runtime_resources_status_synced_idx" ON "deployment_runtime_resources" ("status", "last_synced_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "deployment_runtime_operations" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "deployment_id" uuid NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "service_id" uuid NOT NULL,
    "provider" text NOT NULL,
    "operation" text NOT NULL,
    "idempotency_key" text NOT NULL,
    "request_hash" text NOT NULL,
    "status" text DEFAULT 'running' NOT NULL,
    "external_uid" text,
    "external_name" text,
    "error" text,
    "refusal_code" text,
    "dependency" text,
    "manual_path" text,
    "detail" jsonb,
    "actor_id" text NOT NULL,
    "started_at" timestamp with time zone DEFAULT now() NOT NULL,
    "finished_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "deployment_runtime_operations_provider_check" CHECK ("provider" IN ('kubernetes', 'nomad')),
    CONSTRAINT "deployment_runtime_operations_operation_check" CHECK ("operation" IN ('apply', 'update', 'reconcile', 'delete', 'provision_door')),
    CONSTRAINT "deployment_runtime_operations_status_check" CHECK ("status" IN ('running', 'succeeded', 'failed', 'refused')),
    CONSTRAINT "deployment_runtime_operations_request_hash_check" CHECK ("request_hash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "deployment_runtime_operations_idempotency_key_check" CHECK (char_length("idempotency_key") BETWEEN 1 AND 200),
    CONSTRAINT "deployment_runtime_operations_detail_check" CHECK ("detail" IS NULL OR jsonb_typeof("detail") = 'object')
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "deployment_runtime_operations_idempotency_uidx" ON "deployment_runtime_operations" ("deployment_id", "operation", "idempotency_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "deployment_runtime_operations_deployment_started_idx" ON "deployment_runtime_operations" ("deployment_id", "started_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "deployment_runtime_operations_org_status_idx" ON "deployment_runtime_operations" ("organization_id", "status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "runtime_door_provisionings" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "provider" text NOT NULL,
    "cluster_id" text DEFAULT '' NOT NULL,
    "namespace" text DEFAULT '' NOT NULL,
    "resource_kind" text NOT NULL,
    "resource_name" text NOT NULL,
    "external_uid" text,
    "external_generation" integer,
    "external_version" text,
    "spec_hash" text NOT NULL,
    "status" text DEFAULT 'pending' NOT NULL,
    "last_error" text,
    "refusal_code" text,
    "dependency" text,
    "manual_path" text,
    "last_synced_at" timestamp with time zone,
    "revision" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_door_provisionings_provider_check" CHECK ("provider" IN ('kubernetes', 'nomad')),
    CONSTRAINT "runtime_door_provisionings_resource_kind_check" CHECK ("resource_kind" IN ('daemonset', 'configmap', 'host_volume')),
    CONSTRAINT "runtime_door_provisionings_status_check" CHECK ("status" IN ('pending', 'provisioned', 'active', 'failed', 'deleted', 'unknown', 'refused')),
    CONSTRAINT "runtime_door_provisionings_spec_hash_check" CHECK ("spec_hash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "runtime_door_provisionings_resource_name_check" CHECK (char_length("resource_name") BETWEEN 1 AND 253),
    CONSTRAINT "runtime_door_provisionings_revision_check" CHECK ("revision" >= 1),
    CONSTRAINT "runtime_door_provisionings_refusal_check" CHECK ("status" NOT IN ('refused', 'failed') OR "refusal_code" IS NOT NULL),
    CONSTRAINT "runtime_door_provisionings_kubernetes_placement_check" CHECK ("provider" <> 'kubernetes' OR ("cluster_id" <> '' AND "namespace" <> '')),
    CONSTRAINT "runtime_door_provisionings_nomad_placement_check" CHECK ("provider" <> 'nomad' OR ("cluster_id" = '' AND "namespace" <> ''))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "runtime_door_provisionings_external_identity_uidx" ON "runtime_door_provisionings" ("provider", "cluster_id", "namespace", "resource_kind", "resource_name");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_door_provisionings_provider_status_idx" ON "runtime_door_provisionings" ("provider", "status");
