-- 0349_compose_stack_lifecycle.sql
-- H07 F2: persisted compose stack lifecycle manager.
--
-- A stack owns a validated compose document, its ref-only profiles/env refs,
-- source provenance and lifecycle status. Every mutating call records an
-- operation row before acting, so a partial failure or refusal stays visible.
-- Idempotency is scoped per stack and a stack has at most one running operation.

CREATE TABLE IF NOT EXISTS "compose_stacks" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid NOT NULL,
    "environment" text NOT NULL,
    "name" text NOT NULL,
    "origin" text DEFAULT 'managed' NOT NULL,
    "compose_path" text DEFAULT 'compose.yaml' NOT NULL,
    "compose_content" text NOT NULL,
    "compose_hash" text NOT NULL,
    "deployed_hash" text,
    "profiles" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "env_refs" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "source_kind" text DEFAULT 'paste' NOT NULL,
    "source_provider" text,
    "source_connection_id" text,
    "source_repository" text,
    "source_branch" text,
    "source_path" text,
    "source_commit" text,
    "status" text DEFAULT 'stopped' NOT NULL,
    "last_operation_id" uuid,
    "last_error" text,
    "row_version" integer DEFAULT 1 NOT NULL,
    "created_by" text NOT NULL,
    "updated_by" text NOT NULL,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    "updated_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "compose_stacks_origin_check"
        CHECK ("origin" IN ('managed', 'adopted')),
    CONSTRAINT "compose_stacks_source_kind_check"
        CHECK ("source_kind" IN ('paste', 'git', 'adopted')),
    CONSTRAINT "compose_stacks_status_check"
        CHECK ("status" IN ('stopped', 'deploying', 'running', 'degraded', 'failed', 'removing')),
    CONSTRAINT "compose_stacks_row_version_check"
        CHECK ("row_version" >= 1),
    CONSTRAINT "compose_stacks_compose_content_length_check"
        CHECK (length("compose_content") <= 1048576),
    CONSTRAINT "compose_stacks_compose_hash_check"
        CHECK ("compose_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint

ALTER TABLE "compose_stacks"
    DROP CONSTRAINT IF EXISTS "compose_stacks_project_id_fkey";
--> statement-breakpoint

ALTER TABLE "compose_stacks"
    ADD CONSTRAINT "compose_stacks_project_id_fkey"
    FOREIGN KEY ("project_id") REFERENCES "projects"("id")
    ON DELETE CASCADE ON UPDATE NO ACTION;
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "compose_stacks_org_project_env_name_uidx"
    ON "compose_stacks" ("organization_id", "project_id", "environment", "name");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "compose_stacks_org_status_idx"
    ON "compose_stacks" ("organization_id", "status");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "compose_stacks_project_env_idx"
    ON "compose_stacks" ("organization_id", "project_id", "environment");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "compose_stacks_org_updated_idx"
    ON "compose_stacks" ("organization_id", "updated_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "compose_stack_operations" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "stack_id" uuid NOT NULL,
    "organization_id" text NOT NULL,
    "action" text NOT NULL,
    "status" text DEFAULT 'running' NOT NULL,
    "idempotency_key" text,
    "request_fingerprint" text,
    "actor_id" text NOT NULL,
    "actor_label" text NOT NULL,
    "service_results" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "error_code" text,
    "error_message" text,
    "log_excerpt" text,
    "started_at" timestamptz DEFAULT now() NOT NULL,
    "finished_at" timestamptz,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    "updated_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "compose_stack_operations_action_check"
        CHECK ("action" IN ('create', 'update', 'adopt', 'up', 'down', 'redeploy', 'git_sync')),
    CONSTRAINT "compose_stack_operations_status_check"
        CHECK ("status" IN ('running', 'succeeded', 'partial', 'failed', 'refused'))
);
--> statement-breakpoint

ALTER TABLE "compose_stack_operations"
    DROP CONSTRAINT IF EXISTS "compose_stack_operations_stack_id_fkey";
--> statement-breakpoint

ALTER TABLE "compose_stack_operations"
    ADD CONSTRAINT "compose_stack_operations_stack_id_fkey"
    FOREIGN KEY ("stack_id") REFERENCES "compose_stacks"("id")
    ON DELETE CASCADE ON UPDATE NO ACTION;
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "compose_stack_operations_idempotency_uidx"
    ON "compose_stack_operations" ("stack_id", "idempotency_key")
    WHERE "idempotency_key" IS NOT NULL;
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "compose_stack_operations_active_uidx"
    ON "compose_stack_operations" ("stack_id")
    WHERE "status" = 'running';
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "compose_stack_operations_stack_created_idx"
    ON "compose_stack_operations" ("stack_id", "created_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "compose_stack_operations_org_status_idx"
    ON "compose_stack_operations" ("organization_id", "status");
