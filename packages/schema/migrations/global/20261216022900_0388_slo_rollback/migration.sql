-- 0388_slo_rollback.sql
-- I05-1: per service/environment SLO burn-rate auto-rollback policies and the
-- persisted evaluation/rollback action ledger.
--
-- Idempotent on purpose: a restored volume that kept the DDL but lost the
-- migration journal re-runs every statement safely.
--
-- ── TENANT SCOPE ──────────────────────────────────────────────────────────────
-- organization_id is the tenant key on both tables. Service rows cascade with
-- their service; action ledger rows survive policy deletion via
-- ON DELETE SET NULL on policy_id so the audit trail remains.
--
-- ── MAX ONE ROLLBACK PER DEPLOYMENT ───────────────────────────────────────────
-- The partial unique index on (organization_id, from_deployment_id) where
-- rollback_attempt = true and from_deployment_id is not null is the
-- transactional claim: Postgres refuses a second rollback for the same source
-- deployment before the runtime rollback path runs.

CREATE TABLE IF NOT EXISTS "slo_rollback_policies" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "service_id" uuid NOT NULL,
    "environment" text NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "objective" jsonb NOT NULL,
    "windows" jsonb NOT NULL,
    "cooldown_seconds" integer DEFAULT 1800 NOT NULL,
    "min_requests" integer DEFAULT 50 NOT NULL,
    "max_rollbacks_per_deployment" integer DEFAULT 1 NOT NULL,
    "created_by" text,
    "updated_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "slo_rollback_policies_service_id_services_id_fk"
        FOREIGN KEY ("service_id") REFERENCES "services"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "slo_rollback_policies_environment_check"
        CHECK (char_length("environment") BETWEEN 1 AND 100),
    CONSTRAINT "slo_rollback_policies_cooldown_check"
        CHECK ("cooldown_seconds" >= 0 AND "cooldown_seconds" <= 604800),
    CONSTRAINT "slo_rollback_policies_min_requests_check"
        CHECK ("min_requests" >= 1),
    CONSTRAINT "slo_rollback_policies_max_rollbacks_check"
        CHECK ("max_rollbacks_per_deployment" = 1),
    CONSTRAINT "slo_rollback_policies_objective_check"
        CHECK (jsonb_typeof("objective") = 'object'),
    CONSTRAINT "slo_rollback_policies_windows_check"
        CHECK (jsonb_typeof("windows") = 'array' AND jsonb_array_length("windows") BETWEEN 1 AND 4)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "slo_rollback_policies_org_service_env_uidx"
    ON "slo_rollback_policies" ("organization_id", "service_id", "environment");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "slo_rollback_policies_org_service_idx"
    ON "slo_rollback_policies" ("organization_id", "service_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "slo_rollback_policies_enabled_idx"
    ON "slo_rollback_policies" ("enabled", "updated_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "slo_rollback_actions" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "policy_id" uuid,
    "service_id" uuid NOT NULL,
    "environment" text NOT NULL,
    "trigger_kind" text NOT NULL,
    "status" text NOT NULL,
    "rollback_attempt" boolean DEFAULT false NOT NULL,
    "from_deployment_id" uuid,
    "target_deployment_id" uuid,
    "rollback_deployment_id" uuid,
    "reason" text,
    "actor_id" text,
    "details" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "slo_rollback_actions_policy_id_slo_rollback_policies_id_fk"
        FOREIGN KEY ("policy_id") REFERENCES "slo_rollback_policies"("id")
        ON DELETE SET NULL ON UPDATE NO ACTION,
    CONSTRAINT "slo_rollback_actions_service_id_services_id_fk"
        FOREIGN KEY ("service_id") REFERENCES "services"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "slo_rollback_actions_trigger_kind_check"
        CHECK ("trigger_kind" IN ('manual', 'scheduler')),
    CONSTRAINT "slo_rollback_actions_status_check"
        CHECK ("status" IN ('disabled', 'insufficient_data', 'min_requests_not_met', 'no_breach', 'cooldown_active', 'max_rollbacks_reached', 'no_rollback_target', 'rollback_claimed', 'rollback_queued', 'rollback_refused', 'rollback_failed')),
    CONSTRAINT "slo_rollback_actions_environment_check"
        CHECK (char_length("environment") BETWEEN 1 AND 100),
    CONSTRAINT "slo_rollback_actions_claim_check"
        CHECK (NOT "rollback_attempt" OR "from_deployment_id" IS NOT NULL),
    CONSTRAINT "slo_rollback_actions_reason_check"
        CHECK ("reason" IS NULL OR char_length("reason") <= 1000),
    CONSTRAINT "slo_rollback_actions_details_check"
        CHECK (jsonb_typeof("details") = 'object')
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "slo_rollback_actions_one_per_deployment_uidx"
    ON "slo_rollback_actions" ("organization_id", "from_deployment_id")
    WHERE "rollback_attempt" = true AND "from_deployment_id" IS NOT NULL;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "slo_rollback_actions_org_policy_created_idx"
    ON "slo_rollback_actions" ("organization_id", "policy_id", "created_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "slo_rollback_actions_org_service_env_created_idx"
    ON "slo_rollback_actions" ("organization_id", "service_id", "environment", "created_at");
