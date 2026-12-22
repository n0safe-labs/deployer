-- 0390_drift_reconciliation.sql
-- I05 feature 3: actual-state drift detection + auto-reconcile policies,
-- persisted reports and the per-service reconcile action ledger.
-- Idempotent for restored volumes.

CREATE TABLE IF NOT EXISTS "fleet_drift_policies" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "environment" text NOT NULL,
    "environment_id" uuid,
    "scope_key" text NOT NULL,
    "mode" text DEFAULT 'alert' NOT NULL,
    "cooldown_seconds" integer DEFAULT 300 NOT NULL,
    "paused_until" timestamptz,
    "pause_lease_owner" text,
    "pause_reason" text,
    "cooldown_until" timestamptz,
    "row_version" integer DEFAULT 1 NOT NULL,
    "created_by" text NOT NULL,
    "updated_by" text NOT NULL,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    "updated_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "fleet_drift_policies_scope_key_check"
        CHECK ("scope_key" = "organization_id" || '|' || "environment"),
    CONSTRAINT "fleet_drift_policies_mode_check"
        CHECK ("mode" IN ('alert', 'reconcile', 'ignore')),
    CONSTRAINT "fleet_drift_policies_cooldown_check"
        CHECK ("cooldown_seconds" >= 0 AND "cooldown_seconds" <= 86400),
    CONSTRAINT "fleet_drift_policies_row_version_check"
        CHECK ("row_version" >= 1),
    CONSTRAINT "fleet_drift_policies_environment_check"
        CHECK (char_length("environment") >= 1 AND char_length("environment") <= 120),
    CONSTRAINT "fleet_drift_policies_actor_check"
        CHECK (char_length("created_by") >= 1 AND char_length("created_by") <= 200 AND char_length("updated_by") >= 1 AND char_length("updated_by") <= 200),
    CONSTRAINT "fleet_drift_policies_pause_check"
        CHECK (("pause_lease_owner" IS NULL OR (char_length("pause_lease_owner") >= 1 AND char_length("pause_lease_owner") <= 200)) AND ("pause_reason" IS NULL OR char_length("pause_reason") <= 500))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "fleet_drift_policies_scope_key_uidx"
    ON "fleet_drift_policies" ("scope_key");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "fleet_drift_policies_org_env_uidx"
    ON "fleet_drift_policies" ("organization_id", "environment");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fleet_drift_policies_org_updated_idx"
    ON "fleet_drift_policies" ("organization_id", "updated_at" DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "fleet_drift_reports" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "environment" text NOT NULL,
    "environment_id" uuid,
    "project_id" uuid,
    "scope_key" text NOT NULL,
    "mode" text NOT NULL,
    "trigger" text NOT NULL,
    "status" text NOT NULL,
    "total_services" integer DEFAULT 0 NOT NULL,
    "drifted_count" integer DEFAULT 0 NOT NULL,
    "clean_count" integer DEFAULT 0 NOT NULL,
    "reconciled_count" integer DEFAULT 0 NOT NULL,
    "refused_count" integer DEFAULT 0 NOT NULL,
    "report" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "refusal_code" text,
    "refusal_dependency" text,
    "refusal_manual_path" text,
    "refusal_reason" text,
    "created_by" text NOT NULL,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    "updated_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "fleet_drift_reports_scope_key_check"
        CHECK ("scope_key" = "organization_id" || '|' || "environment"),
    CONSTRAINT "fleet_drift_reports_mode_check"
        CHECK ("mode" IN ('alert', 'reconcile', 'ignore')),
    CONSTRAINT "fleet_drift_reports_trigger_check"
        CHECK ("trigger" IN ('manual', 'scheduled')),
    CONSTRAINT "fleet_drift_reports_status_check"
        CHECK ("status" IN ('clean', 'drifted', 'reconciled', 'partial', 'refused', 'ignored')),
    CONSTRAINT "fleet_drift_reports_counts_check"
        CHECK ("total_services" >= 0 AND "drifted_count" >= 0 AND "clean_count" >= 0 AND "reconciled_count" >= 0 AND "refused_count" >= 0),
    CONSTRAINT "fleet_drift_reports_report_check"
        CHECK (jsonb_typeof("report") = 'object' AND pg_column_size("report") <= 131072),
    CONSTRAINT "fleet_drift_reports_environment_check"
        CHECK (char_length("environment") >= 1 AND char_length("environment") <= 120),
    CONSTRAINT "fleet_drift_reports_actor_check"
        CHECK (char_length("created_by") >= 1 AND char_length("created_by") <= 200),
    CONSTRAINT "fleet_drift_reports_refusal_check"
        CHECK (("refusal_code" IS NULL OR char_length("refusal_code") <= 120) AND ("refusal_dependency" IS NULL OR char_length("refusal_dependency") <= 120) AND ("refusal_reason" IS NULL OR char_length("refusal_reason") <= 2000))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fleet_drift_reports_org_env_created_idx"
    ON "fleet_drift_reports" ("organization_id", "environment", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fleet_drift_reports_org_created_idx"
    ON "fleet_drift_reports" ("organization_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fleet_drift_reports_org_status_idx"
    ON "fleet_drift_reports" ("organization_id", "status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "fleet_drift_actions" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "report_id" uuid NOT NULL,
    "environment" text NOT NULL,
    "service_id" uuid NOT NULL,
    "project_id" uuid,
    "expected_deployment_id" uuid,
    "expected_image_ref" text,
    "actual_deployment_id" text,
    "actual_image_ref" text,
    "drift_type" text NOT NULL,
    "severity" text NOT NULL,
    "outcome" text NOT NULL,
    "triggered_deployment_id" uuid,
    "refusal_code" text,
    "refusal_dependency" text,
    "refusal_manual_path" text,
    "refusal_reason" text,
    "detail" text DEFAULT '' NOT NULL,
    "created_by" text NOT NULL,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "fleet_drift_actions_drift_type_check"
        CHECK ("drift_type" IN ('deployment_id_mismatch', 'image_ref_mismatch', 'both_mismatch', 'never_deployed', 'failed')),
    CONSTRAINT "fleet_drift_actions_severity_check"
        CHECK ("severity" IN ('minor', 'major')),
    CONSTRAINT "fleet_drift_actions_outcome_check"
        CHECK ("outcome" IN ('triggered', 'refused', 'alerted', 'ignored', 'skipped_paused', 'skipped_cooldown')),
    CONSTRAINT "fleet_drift_actions_detail_check"
        CHECK (char_length("detail") <= 2000),
    CONSTRAINT "fleet_drift_actions_refusal_check"
        CHECK (("refusal_code" IS NULL OR char_length("refusal_code") <= 120) AND ("refusal_dependency" IS NULL OR char_length("refusal_dependency") <= 120) AND ("refusal_reason" IS NULL OR char_length("refusal_reason") <= 2000)),
    CONSTRAINT "fleet_drift_actions_actor_check"
        CHECK (char_length("created_by") >= 1 AND char_length("created_by") <= 200),
    CONSTRAINT "fleet_drift_actions_report_id_fk"
        FOREIGN KEY ("report_id") REFERENCES "fleet_drift_reports"("id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "fleet_drift_actions_report_service_uidx"
    ON "fleet_drift_actions" ("report_id", "service_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fleet_drift_actions_report_created_idx"
    ON "fleet_drift_actions" ("report_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fleet_drift_actions_org_created_idx"
    ON "fleet_drift_actions" ("organization_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fleet_drift_actions_org_service_idx"
    ON "fleet_drift_actions" ("organization_id", "service_id", "created_at" DESC);
