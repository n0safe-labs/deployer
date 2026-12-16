-- 0291_deployment_runtime_bindings.sql
-- G05 feature 4: persisted node/socket/volume/ownership/token binding for the
-- workload runtime door, with optimistic revision and typed refusal/failure
-- records. The token VALUE is never stored, only its path and mode.

CREATE TABLE IF NOT EXISTS "deployment_runtime_bindings" (
    "id" uuid DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "deployment_id" uuid NOT NULL,
    "service_id" uuid NOT NULL,
    "workload_id" text NOT NULL,
    "node_id" text NOT NULL,
    "runner_type" text DEFAULT 'docker' NOT NULL,
    "socket_path" text DEFAULT '/run/deployer-runtime/runtime.sock' NOT NULL,
    "volume_name" text DEFAULT 'deployer-node-runtime' NOT NULL,
    "uid" integer DEFAULT 1001 NOT NULL,
    "gid" integer DEFAULT 1001 NOT NULL,
    "socket_mode" integer DEFAULT 432 NOT NULL,
    "token_path" text DEFAULT '/run/deployer-runtime/token' NOT NULL,
    "token_mode" integer DEFAULT 256 NOT NULL,
    "status" text DEFAULT 'pending' NOT NULL,
    "refusal_code" text,
    "refusal_reason" text,
    "revision" integer DEFAULT 1 NOT NULL,
    "bound_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "deployment_runtime_bindings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "deployment_runtime_bindings_status_check" CHECK ("status" IN ('pending', 'bound', 'refused', 'failed')),
    CONSTRAINT "deployment_runtime_bindings_uid_gid_check" CHECK ("uid" BETWEEN 1 AND 2147483647 AND "gid" BETWEEN 1 AND 2147483647),
    CONSTRAINT "deployment_runtime_bindings_modes_check" CHECK ("socket_mode" BETWEEN 1 AND 511 AND "token_mode" BETWEEN 1 AND 511),
    CONSTRAINT "deployment_runtime_bindings_revision_check" CHECK ("revision" >= 1),
    CONSTRAINT "deployment_runtime_bindings_refusal_check" CHECK ("status" NOT IN ('refused', 'failed') OR "refusal_code" IS NOT NULL),
    CONSTRAINT "deployment_runtime_bindings_socket_path_check" CHECK (char_length("socket_path") > 0 AND char_length("volume_name") > 0 AND char_length("token_path") > 0)
);
--> statement-breakpoint

ALTER TABLE "deployment_runtime_bindings"
    DROP CONSTRAINT IF EXISTS "deployment_runtime_bindings_project_id_projects_id_fk";
--> statement-breakpoint

ALTER TABLE "deployment_runtime_bindings"
    ADD CONSTRAINT "deployment_runtime_bindings_project_id_projects_id_fk"
    FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
--> statement-breakpoint

ALTER TABLE "deployment_runtime_bindings"
    DROP CONSTRAINT IF EXISTS "deployment_runtime_bindings_deployment_id_deployments_id_fk";
--> statement-breakpoint

ALTER TABLE "deployment_runtime_bindings"
    ADD CONSTRAINT "deployment_runtime_bindings_deployment_id_deployments_id_fk"
    FOREIGN KEY ("deployment_id") REFERENCES "deployments"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
--> statement-breakpoint

ALTER TABLE "deployment_runtime_bindings"
    DROP CONSTRAINT IF EXISTS "deployment_runtime_bindings_service_id_services_id_fk";
--> statement-breakpoint

ALTER TABLE "deployment_runtime_bindings"
    ADD CONSTRAINT "deployment_runtime_bindings_service_id_services_id_fk"
    FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "deployment_runtime_bindings_scope_uidx"
    ON "deployment_runtime_bindings" ("deployment_id", "workload_id", "node_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "deployment_runtime_bindings_org_status_idx"
    ON "deployment_runtime_bindings" ("organization_id", "status");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "deployment_runtime_bindings_service_status_idx"
    ON "deployment_runtime_bindings" ("service_id", "status");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "deployment_runtime_bindings_node_status_idx"
    ON "deployment_runtime_bindings" ("node_id", "status");
