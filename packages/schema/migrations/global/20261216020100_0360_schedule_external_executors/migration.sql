-- 0360_schedule_external_executors.sql
-- H09 F3: persisted schedule <-> external Kubernetes CronJob / Nomad periodic job
-- mapping and idempotent operation ledger. Idempotent for restored volumes.

CREATE TABLE IF NOT EXISTS "schedule_external_resources" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "schedule_id" uuid NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid NOT NULL,
    "service_id" uuid NOT NULL,
    "provider" text NOT NULL,
    "cluster_id" text DEFAULT '' NOT NULL,
    "namespace" text DEFAULT '' NOT NULL,
    "external_uid" text,
    "external_name" text,
    "job_name" text NOT NULL,
    "datacenter" text DEFAULT '' NOT NULL,
    "status" text DEFAULT 'pending' NOT NULL,
    "spec_hash" text NOT NULL,
    "last_synced_at" timestamp with time zone,
    "last_error" text,
    "refusal_code" text,
    "dependency" text,
    "idempotency_key" text,
    "row_version" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "schedule_external_resources_provider_check" CHECK ("provider" IN ('kubernetes', 'nomad')),
    CONSTRAINT "schedule_external_resources_status_check" CHECK ("status" IN ('pending', 'provisioned', 'active', 'suspended', 'failed', 'deleted', 'unknown')),
    CONSTRAINT "schedule_external_resources_row_version_check" CHECK ("row_version" >= 1),
    CONSTRAINT "schedule_external_resources_spec_hash_check" CHECK ("spec_hash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "schedule_external_resources_job_name_check" CHECK (char_length("job_name") BETWEEN 1 AND 128),
    CONSTRAINT "schedule_external_resources_kubernetes_placement_check" CHECK ("provider" <> 'kubernetes' OR ("cluster_id" <> '' AND "namespace" <> '')),
    CONSTRAINT "schedule_external_resources_nomad_placement_check" CHECK ("provider" <> 'nomad' OR ("cluster_id" = '' AND "datacenter" <> '' AND "namespace" <> '')),
    CONSTRAINT "schedule_external_resources_schedule_id_service_schedules_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "service_schedules"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "schedule_external_resources_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "schedule_external_resources_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE CASCADE ON UPDATE NO ACTION
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "schedule_external_resources_schedule_provider_uidx" ON "schedule_external_resources" ("schedule_id", "provider");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "schedule_external_resources_external_name_uidx" ON "schedule_external_resources" ("provider", "cluster_id", "namespace", "job_name");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "schedule_external_resources_org_project_service_idx" ON "schedule_external_resources" ("organization_id", "project_id", "service_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "schedule_external_resources_status_synced_idx" ON "schedule_external_resources" ("status", "last_synced_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "schedule_executor_operations" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "schedule_id" uuid NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid NOT NULL,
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
    CONSTRAINT "schedule_executor_operations_provider_check" CHECK ("provider" IN ('kubernetes', 'nomad')),
    CONSTRAINT "schedule_executor_operations_operation_check" CHECK ("operation" IN ('create', 'update', 'suspend', 'resume', 'trigger', 'sync', 'delete')),
    CONSTRAINT "schedule_executor_operations_status_check" CHECK ("status" IN ('running', 'succeeded', 'failed', 'refused')),
    CONSTRAINT "schedule_executor_operations_request_hash_check" CHECK ("request_hash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "schedule_executor_operations_idempotency_key_check" CHECK (char_length("idempotency_key") BETWEEN 1 AND 200),
    CONSTRAINT "schedule_executor_operations_detail_check" CHECK ("detail" IS NULL OR jsonb_typeof("detail") = 'object'),
    CONSTRAINT "schedule_executor_operations_schedule_id_service_schedules_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "service_schedules"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "schedule_executor_operations_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "schedule_executor_operations_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE CASCADE ON UPDATE NO ACTION
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "schedule_executor_operations_idempotency_uidx" ON "schedule_executor_operations" ("schedule_id", "operation", "idempotency_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "schedule_executor_operations_schedule_started_idx" ON "schedule_executor_operations" ("schedule_id", "started_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "schedule_executor_operations_org_status_idx" ON "schedule_executor_operations" ("organization_id", "status");
