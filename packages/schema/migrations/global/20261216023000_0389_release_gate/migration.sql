-- 0389_release_gate.sql
-- I05 feature 2: verify-before-flip smoke gate runs and traffic shadow policies/state.
--
-- Idempotent on purpose: a restored volume that kept the DDL but lost the
-- migration journal re-runs every statement safely.
--
-- ── TENANT SCOPE ──────────────────────────────────────────────────────────────
-- organization_id / project_id / service_id / deployment_id are stamped from the
-- stored deployment or service scope, never from caller-supplied tenant ids.
-- Reads are keyed by deployment (gate) or service+environment (shadow) and
-- scoped by organization_id.
--
-- ── HONEST RESULTS ────────────────────────────────────────────────────────────
-- release_gate_runs.checks stores the per-check verdict projection. traffic
-- shadow observation counts stay NULL when no observation source answered;
-- NULL means unknown, never zero.

CREATE TABLE IF NOT EXISTS "release_gate_runs" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid NOT NULL,
    "deployment_id" uuid NOT NULL,
    "service_id" uuid NOT NULL,
    "environment" text NOT NULL,
    "status" text DEFAULT 'pending' NOT NULL,
    "candidate" jsonb NOT NULL,
    "checks" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "refusal_code" text,
    "error" text,
    "started_at" timestamp with time zone DEFAULT now() NOT NULL,
    "finished_at" timestamp with time zone,
    "duration_ms" integer,
    "actor_id" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "release_gate_runs_status_check" CHECK ("status" IN ('pending', 'running', 'passed', 'failed', 'refused', 'not_configured')),
    CONSTRAINT "release_gate_runs_environment_check" CHECK (char_length("environment") BETWEEN 1 AND 128),
    CONSTRAINT "release_gate_runs_candidate_object_check" CHECK (jsonb_typeof("candidate") = 'object'),
    CONSTRAINT "release_gate_runs_checks_array_check" CHECK (jsonb_typeof("checks") = 'array'),
    CONSTRAINT "release_gate_runs_duration_check" CHECK ("duration_ms" IS NULL OR "duration_ms" >= 0),
    CONSTRAINT "release_gate_runs_refusal_check" CHECK ("status" NOT IN ('failed', 'refused', 'not_configured') OR "refusal_code" IS NOT NULL)
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "release_gate_runs_deployment_created_idx"
    ON "release_gate_runs" ("organization_id", "deployment_id", "created_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "release_gate_runs_service_status_idx"
    ON "release_gate_runs" ("organization_id", "service_id", "status");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "traffic_shadow_policies" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid NOT NULL,
    "service_id" uuid NOT NULL,
    "environment" text NOT NULL,
    "enabled" boolean DEFAULT false NOT NULL,
    "candidate" jsonb NOT NULL,
    "sample_percent" integer DEFAULT 100 NOT NULL,
    "header_matches" jsonb,
    "methods" jsonb,
    "path_prefix" text,
    "updated_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "traffic_shadow_policies_environment_check" CHECK (char_length("environment") BETWEEN 1 AND 128),
    CONSTRAINT "traffic_shadow_policies_sample_percent_check" CHECK ("sample_percent" BETWEEN 1 AND 100),
    CONSTRAINT "traffic_shadow_policies_candidate_object_check" CHECK (jsonb_typeof("candidate") = 'object'),
    CONSTRAINT "traffic_shadow_policies_header_matches_object_check" CHECK ("header_matches" IS NULL OR jsonb_typeof("header_matches") = 'object'),
    CONSTRAINT "traffic_shadow_policies_methods_array_check" CHECK ("methods" IS NULL OR jsonb_typeof("methods") = 'array'),
    CONSTRAINT "traffic_shadow_policies_path_prefix_check" CHECK ("path_prefix" IS NULL OR (char_length("path_prefix") BETWEEN 1 AND 255 AND left("path_prefix", 1) = '/'))
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "traffic_shadow_policies_org_service_env_uidx"
    ON "traffic_shadow_policies" ("organization_id", "service_id", "environment");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "traffic_shadow_policies_org_service_idx"
    ON "traffic_shadow_policies" ("organization_id", "service_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "traffic_shadow_states" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid NOT NULL,
    "service_id" uuid NOT NULL,
    "environment" text NOT NULL,
    "policy_id" uuid NOT NULL,
    "enabled" boolean DEFAULT false NOT NULL,
    "status" text DEFAULT 'disabled' NOT NULL,
    "descriptor" jsonb,
    "refusal_code" text,
    "refusal_reason" text,
    "dependency" text,
    "manual_path" text,
    "mirrored_requests" integer,
    "total_requests" integer,
    "window_started_at" timestamp with time zone,
    "window_ended_at" timestamp with time zone,
    "observed_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "traffic_shadow_states_status_check" CHECK ("status" IN ('disabled', 'configured', 'refused', 'unknown', 'observed')),
    CONSTRAINT "traffic_shadow_states_environment_check" CHECK (char_length("environment") BETWEEN 1 AND 128),
    CONSTRAINT "traffic_shadow_states_mirrored_requests_check" CHECK ("mirrored_requests" IS NULL OR "mirrored_requests" >= 0),
    CONSTRAINT "traffic_shadow_states_total_requests_check" CHECK ("total_requests" IS NULL OR "total_requests" >= 0),
    CONSTRAINT "traffic_shadow_states_counts_order_check" CHECK ("mirrored_requests" IS NULL OR "total_requests" IS NULL OR "mirrored_requests" <= "total_requests"),
    CONSTRAINT "traffic_shadow_states_descriptor_check" CHECK ("status" <> 'configured' OR "descriptor" IS NOT NULL),
    CONSTRAINT "traffic_shadow_states_refusal_check" CHECK ("status" NOT IN ('refused', 'unknown') OR "refusal_code" IS NOT NULL)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "traffic_shadow_states_org_service_env_uidx"
    ON "traffic_shadow_states" ("organization_id", "service_id", "environment");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "traffic_shadow_states_policy_idx"
    ON "traffic_shadow_states" ("policy_id");
