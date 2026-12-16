-- 0268_runtime_capability_policy.sql
-- G01: operator-controlled runtime capability policies at organization,
-- project and deployment scope.
--
-- ── WHY ONE TABLE WITH A TYPED SCOPE ────────────────────────────────────────
-- The operator chooses which runtime features and workload scopes a target may
-- use, and which procedures are denied outright. Each row applies at exactly one
-- of organization, project or deployment; the CHECK makes an incoherent scope
-- impossible and `scope_ref` is the target id used by the policy lookup.
--
-- ── WHY REVISION ────────────────────────────────────────────────────────────
-- Two operators editing one policy is normal during an incident. Writes name the
-- revision they read; a stale write is refused instead of silently overwriting.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- Every object is created conditionally, so a restored volume that still has the
-- DDL but lost the migration journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "runtime_capability_policies" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "scope_kind" text NOT NULL,
    "scope_ref" text NOT NULL,
    "project_id" uuid,
    "deployment_id" uuid,
    "allowed_features" jsonb NOT NULL,
    "denied_procedures" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "allowed_scopes" jsonb NOT NULL,
    "revision" integer DEFAULT 1 NOT NULL,
    "updated_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_capability_policies_scope_kind_check"
        CHECK ("scope_kind" IN ('organization', 'project', 'deployment')),
    CONSTRAINT "runtime_capability_policies_revision_check"
        CHECK ("revision" >= 1),
    CONSTRAINT "runtime_capability_policies_scope_check"
        CHECK (
            ("scope_kind" = 'organization'
                AND "project_id" IS NULL
                AND "deployment_id" IS NULL
                AND "scope_ref" = "organization_id")
            OR ("scope_kind" = 'project'
                AND "project_id" IS NOT NULL
                AND "deployment_id" IS NULL
                AND "scope_ref" = "project_id"::text)
            OR ("scope_kind" = 'deployment'
                AND "deployment_id" IS NOT NULL
                AND "project_id" IS NULL
                AND "scope_ref" = "deployment_id"::text)
        ),
    CONSTRAINT "runtime_capability_policies_allowed_features_array_check"
        CHECK (jsonb_typeof("allowed_features") = 'array'),
    CONSTRAINT "runtime_capability_policies_denied_procedures_array_check"
        CHECK (jsonb_typeof("denied_procedures") = 'array'),
    CONSTRAINT "runtime_capability_policies_allowed_scopes_array_check"
        CHECK (jsonb_typeof("allowed_scopes") = 'array'),
    CONSTRAINT "runtime_capability_policies_project_id_projects_id_fk"
        FOREIGN KEY ("project_id") REFERENCES "projects"("id")
        ON DELETE CASCADE,
    CONSTRAINT "runtime_capability_policies_deployment_id_deployments_id_fk"
        FOREIGN KEY ("deployment_id") REFERENCES "deployments"("id")
        ON DELETE CASCADE
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "runtime_capability_policies_org_scope_uidx"
    ON "runtime_capability_policies" ("organization_id", "scope_kind", "scope_ref");
--> statement-breakpoint

-- ── RUNTIME APP CHANGE NOTIFICATIONS ───────────────────────────────────────
-- Event-driven config/flags watch SSE uses LISTEN deployer_runtime_app_changes
-- (no polling). Statement-level triggers notify once per statement;
-- the payload is only the table name, and the domain watch re-reads the
-- authoritative snapshot instead of trusting the notification as the data.

CREATE OR REPLACE FUNCTION "deployer_notify_runtime_app_change"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    PERFORM pg_notify('deployer_runtime_app_changes', TG_TABLE_NAME);
    RETURN NULL;
END;
$$;
--> statement-breakpoint

DROP TRIGGER IF EXISTS "runtime_app_change_notify_feature_flags" ON "feature_flags";
--> statement-breakpoint
CREATE TRIGGER "runtime_app_change_notify_feature_flags"
    AFTER INSERT OR UPDATE OR DELETE ON "feature_flags"
    FOR EACH STATEMENT
    EXECUTE FUNCTION "deployer_notify_runtime_app_change"();
--> statement-breakpoint

DROP TRIGGER IF EXISTS "runtime_app_change_notify_deployments" ON "deployments";
--> statement-breakpoint
CREATE TRIGGER "runtime_app_change_notify_deployments"
    AFTER INSERT OR UPDATE OR DELETE ON "deployments"
    FOR EACH STATEMENT
    EXECUTE FUNCTION "deployer_notify_runtime_app_change"();
--> statement-breakpoint

DROP TRIGGER IF EXISTS "runtime_app_change_notify_deployment_manifests" ON "deployment_manifests";
--> statement-breakpoint
CREATE TRIGGER "runtime_app_change_notify_deployment_manifests"
    AFTER INSERT OR UPDATE OR DELETE ON "deployment_manifests"
    FOR EACH STATEMENT
    EXECUTE FUNCTION "deployer_notify_runtime_app_change"();
--> statement-breakpoint

DROP TRIGGER IF EXISTS "runtime_app_change_notify_runtime_capability_policies" ON "runtime_capability_policies";
--> statement-breakpoint
CREATE TRIGGER "runtime_app_change_notify_runtime_capability_policies"
    AFTER INSERT OR UPDATE OR DELETE ON "runtime_capability_policies"
    FOR EACH STATEMENT
    EXECUTE FUNCTION "deployer_notify_runtime_app_change"();
--> statement-breakpoint

DROP TRIGGER IF EXISTS "runtime_app_change_notify_environment_variables" ON "environment_variables";
--> statement-breakpoint
CREATE TRIGGER "runtime_app_change_notify_environment_variables"
    AFTER INSERT OR UPDATE OR DELETE ON "environment_variables"
    FOR EACH STATEMENT
    EXECUTE FUNCTION "deployer_notify_runtime_app_change"();
