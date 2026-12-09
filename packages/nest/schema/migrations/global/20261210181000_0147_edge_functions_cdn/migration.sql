-- 0147_edge_functions_cdn.sql
-- B10: edge-function definitions with a real deploy/rollback ledger, and CDN
-- configuration plus a purge ledger for hosts the ONE ingress already publishes.
--
-- ── WHY VERSIONS ARE SEPARATE FROM THE DEFINITION ──────────────────────────
-- `edge_functions` is the current edit. `edge_function_versions` is the
-- append-only snapshot every deploy sends. An edit of source/env/route/domain
-- bumps `version` and writes one snapshot in the same transaction, so a
-- rollback can name a version whose content can no longer be overwritten.
--
-- ── WHY REFUSALS ARE ROWS ──────────────────────────────────────────────────
-- The edge provider may not be configured. `edge_function_deployments` records
-- EVERY attempt with a mandatory outcome (`deployed`, `refused`, `failed`) and a
-- reason code (`not_configured`, `provider_unreachable`, `provider_rejected`,
-- `invalid_response`, `invalid_target`). Only `deployed` may advance
-- `deployed_version` / `deployed_at`; a refusal leaves the previous version in
-- place instead of claiming the new one went live.
--
-- ── WHY env_refs HOLDS REFERENCES ONLY ─────────────────────────────────────
-- `env_refs` is `{ key, secretRef }[]`: an environment NAME and a reference to a
-- secret, never the secret value. Snapshots and the deploy ledger can be read
-- without exposing a credential.
--
-- ── CDN: NO SECOND INGRESS ─────────────────────────────────────────────────
-- `cdn_configurations.host` names a host that `ingress_lane_publications`
-- already serves. This migration creates no route, record or ingress object.
-- `provider = 'none'` is a first-class value: the configuration is declarative
-- only, and a purge records a `not_configured` refusal.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Every object is created conditionally, so a restored volume that still has the
-- DDL but lost the migration journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "edge_functions" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid NOT NULL,
    "service_id" uuid,
    "name" text NOT NULL,
    "slug" text NOT NULL,
    "runtime" text NOT NULL,
    "route" text NOT NULL,
    "domain" text NOT NULL,
    "source_kind" text NOT NULL,
    "source" text NOT NULL,
    "env_refs" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "version" integer DEFAULT 1 NOT NULL,
    "deployed_version" integer,
    "deployed_at" timestamp with time zone,
    "row_version" integer DEFAULT 1 NOT NULL,
    "created_by" text,
    "updated_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "edge_functions_project_id_projects_id_fk"
        FOREIGN KEY ("project_id") REFERENCES "projects"("id")
        ON DELETE CASCADE,
    CONSTRAINT "edge_functions_service_id_services_id_fk"
        FOREIGN KEY ("service_id") REFERENCES "services"("id")
        ON DELETE SET NULL,
    CONSTRAINT "edge_functions_runtime_check"
        CHECK ("runtime" IN ('javascript', 'wasm', 'container')),
    CONSTRAINT "edge_functions_source_kind_check"
        CHECK ("source_kind" IN ('inline', 'artifact_ref')),
    CONSTRAINT "edge_functions_route_check"
        CHECK ("route" LIKE '/%'),
    CONSTRAINT "edge_functions_domain_lowercase_check"
        CHECK ("domain" = lower("domain")),
    CONSTRAINT "edge_functions_version_check"
        CHECK ("version" >= 1),
    CONSTRAINT "edge_functions_row_version_check"
        CHECK ("row_version" >= 1),
    CONSTRAINT "edge_functions_env_refs_array_check"
        CHECK (jsonb_typeof("env_refs") = 'array')
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "edge_functions_project_slug_uq"
    ON "edge_functions" ("project_id", "slug");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "edge_functions_org_created_idx"
    ON "edge_functions" ("organization_id", "created_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "edge_functions_project_idx"
    ON "edge_functions" ("project_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "edge_functions_service_idx"
    ON "edge_functions" ("service_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "edge_function_versions" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "function_id" uuid NOT NULL,
    "version" integer NOT NULL,
    "runtime" text NOT NULL,
    "route" text NOT NULL,
    "domain" text NOT NULL,
    "source_kind" text NOT NULL,
    "source" text NOT NULL,
    "env_refs" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "created_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "edge_function_versions_function_id_edge_functions_id_fk"
        FOREIGN KEY ("function_id") REFERENCES "edge_functions"("id")
        ON DELETE CASCADE,
    CONSTRAINT "edge_function_versions_version_check"
        CHECK ("version" >= 1)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "edge_function_versions_function_version_uq"
    ON "edge_function_versions" ("function_id", "version");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "edge_function_deployments" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "function_id" uuid NOT NULL,
    "version" integer NOT NULL,
    "action" text NOT NULL,
    "outcome" text NOT NULL,
    "reason_code" text,
    "detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "actor" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "edge_function_deployments_function_id_edge_functions_id_fk"
        FOREIGN KEY ("function_id") REFERENCES "edge_functions"("id")
        ON DELETE CASCADE,
    CONSTRAINT "edge_function_deployments_action_check"
        CHECK ("action" IN ('deploy', 'rollback')),
    CONSTRAINT "edge_function_deployments_outcome_check"
        CHECK ("outcome" IN ('deployed', 'refused', 'failed')),
    CONSTRAINT "edge_function_deployments_reason_code_check"
        CHECK ("reason_code" IS NULL OR "reason_code" IN ('not_configured', 'provider_unreachable', 'provider_rejected', 'invalid_response', 'invalid_target')),
    CONSTRAINT "edge_function_deployments_version_check"
        CHECK ("version" >= 1)
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "edge_function_deployments_function_created_idx"
    ON "edge_function_deployments" ("function_id", "created_at" DESC);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "cdn_configurations" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "host" text NOT NULL,
    "provider" text DEFAULT 'none' NOT NULL,
    "default_ttl_seconds" integer DEFAULT 3600 NOT NULL,
    "cache_rules" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "row_version" integer DEFAULT 1 NOT NULL,
    "created_by" text,
    "updated_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "cdn_configurations_project_id_projects_id_fk"
        FOREIGN KEY ("project_id") REFERENCES "projects"("id")
        ON DELETE CASCADE,
    CONSTRAINT "cdn_configurations_provider_check"
        CHECK ("provider" IN ('none', 'http')),
    CONSTRAINT "cdn_configurations_default_ttl_check"
        CHECK ("default_ttl_seconds" >= 0 AND "default_ttl_seconds" <= 31536000),
    CONSTRAINT "cdn_configurations_cache_rules_array_check"
        CHECK (jsonb_typeof("cache_rules") = 'array'),
    CONSTRAINT "cdn_configurations_row_version_check"
        CHECK ("row_version" >= 1),
    CONSTRAINT "cdn_configurations_host_lowercase_check"
        CHECK ("host" = lower("host"))
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "cdn_configurations_org_host_uq"
    ON "cdn_configurations" ("organization_id", "host");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "cdn_configurations_org_created_idx"
    ON "cdn_configurations" ("organization_id", "created_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "cdn_configurations_project_idx"
    ON "cdn_configurations" ("project_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "cdn_purges" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "config_id" uuid NOT NULL,
    "kind" text NOT NULL,
    "targets" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "outcome" text NOT NULL,
    "reason_code" text,
    "detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "actor" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "cdn_purges_config_id_cdn_configurations_id_fk"
        FOREIGN KEY ("config_id") REFERENCES "cdn_configurations"("id")
        ON DELETE CASCADE,
    CONSTRAINT "cdn_purges_kind_check"
        CHECK ("kind" IN ('all', 'path', 'tag')),
    CONSTRAINT "cdn_purges_outcome_check"
        CHECK ("outcome" IN ('purged', 'refused', 'failed')),
    CONSTRAINT "cdn_purges_reason_code_check"
        CHECK ("reason_code" IS NULL OR "reason_code" IN ('not_configured', 'provider_unreachable', 'provider_rejected', 'invalid_response', 'invalid_target')),
    CONSTRAINT "cdn_purges_targets_array_check"
        CHECK (jsonb_typeof("targets") = 'array')
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "cdn_purges_config_created_idx"
    ON "cdn_purges" ("config_id", "created_at" DESC);
