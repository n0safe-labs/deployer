-- 0277_runtime_health_reports.sql
-- G02: structured runtime liveness/readiness reports with component detail.
--
-- A report records one observation from a workload runner: liveness, readiness,
-- the transition against the previous readiness, and jsonb arrays describing
-- components and dependencies. Enumerated states are constrained here so the
-- health view never has to render an unknown lifecycle value.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- Table, constraints and indexes are created conditionally so a restored
-- volume that kept the DDL but lost the migration journal can re-run this
-- safely.

CREATE TABLE IF NOT EXISTS "runtime_health_reports" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "service_id" uuid NOT NULL,
    "deployment_id" text NOT NULL,
    "environment_id" uuid,
    "environment" text NOT NULL,
    "node_id" text,
    "runner" text NOT NULL,
    "liveness" text NOT NULL,
    "readiness" text NOT NULL,
    "previous_readiness" text,
    "transition" text DEFAULT 'first' NOT NULL,
    "components" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "dependencies" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "details" jsonb,
    "reported_at" timestamp with time zone NOT NULL,
    "received_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_health_reports_liveness_check"
        CHECK ("liveness" IN ('alive', 'dead', 'unknown')),
    CONSTRAINT "runtime_health_reports_readiness_check"
        CHECK ("readiness" IN ('ready', 'degraded', 'not_ready', 'unknown')),
    CONSTRAINT "runtime_health_reports_previous_readiness_check"
        CHECK (
            "previous_readiness" IS NULL
            OR "previous_readiness" IN ('ready', 'degraded', 'not_ready', 'unknown')
        ),
    CONSTRAINT "runtime_health_reports_transition_check"
        CHECK ("transition" IN ('first', 'changed', 'unchanged')),
    CONSTRAINT "runtime_health_reports_components_array_check"
        CHECK (jsonb_typeof("components") = 'array'),
    CONSTRAINT "runtime_health_reports_dependencies_array_check"
        CHECK (jsonb_typeof("dependencies") = 'array')
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "runtime_health_reports_org_service_received_idx"
    ON "runtime_health_reports" ("organization_id", "service_id", "received_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_health_reports_deployment_received_idx"
    ON "runtime_health_reports" ("deployment_id", "received_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_health_reports_service_env_received_idx"
    ON "runtime_health_reports" ("service_id", "environment_id", "received_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_health_reports_service_received_id_idx"
    ON "runtime_health_reports" ("service_id", "received_at" DESC, "id" DESC);
