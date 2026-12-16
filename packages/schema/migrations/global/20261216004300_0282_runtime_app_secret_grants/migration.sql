-- 0282_runtime_app_secret_grants.sql
-- G03: runtime-app secret grants and short-lived secret leases.
--
-- `runtime_app_secret_grants` controls whether a scope (organization, optionally
-- narrowed to project/environment/service) may read or rotate a named secret
-- reference; `step_up_required` marks operations that need fresh confirmation.
-- `runtime_app_secret_leases` records a lease issued for one read/rotate action
-- against a deployment/workload. Neither table stores secret VALUES.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- Tables, constraints and indexes are created conditionally so a restored
-- volume that kept the DDL but lost the migration journal can re-run this
-- safely.

CREATE TABLE IF NOT EXISTS "runtime_app_secret_grants" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "environment_id" uuid,
    "service_id" uuid,
    "secret_ref" text NOT NULL,
    "allow_read" boolean DEFAULT true NOT NULL,
    "allow_rotate" boolean DEFAULT true NOT NULL,
    "step_up_required" boolean DEFAULT false NOT NULL,
    "created_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_secret_grants_secret_ref_check"
        CHECK (char_length("secret_ref") BETWEEN 1 AND 300)
);
--> statement-breakpoint

-- One grant per (organization, project/environment/service scope, secret_ref).
-- NULL scope columns coalesce to the nil uuid so uniqueness covers unscoped
-- rows as well.
CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_secret_grants_scope_ref_uidx"
    ON "runtime_app_secret_grants" (
        "organization_id",
        COALESCE("project_id", '00000000-0000-0000-0000-000000000000'::uuid),
        COALESCE("environment_id", '00000000-0000-0000-0000-000000000000'::uuid),
        COALESCE("service_id", '00000000-0000-0000-0000-000000000000'::uuid),
        "secret_ref"
    );
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_secret_grants_org_ref_idx"
    ON "runtime_app_secret_grants" ("organization_id", "secret_ref");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "runtime_app_secret_leases" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "environment_id" uuid,
    "environment" text,
    "service_id" uuid NOT NULL,
    "deployment_id" text NOT NULL,
    "workload_id" text NOT NULL,
    "secret_ref" text NOT NULL,
    "secret_kind" text NOT NULL,
    "action" text NOT NULL,
    "status" text DEFAULT 'active' NOT NULL,
    "issued_at" timestamp with time zone DEFAULT now() NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "revoked_at" timestamp with time zone,
    "used_at" timestamp with time zone,
    "reason" text,
    "metadata" jsonb,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_secret_leases_secret_kind_check"
        CHECK ("secret_kind" IN ('environment_variable', 'secret_reference', 'external_provider', 'platform_secret')),
    CONSTRAINT "runtime_app_secret_leases_action_check"
        CHECK ("action" IN ('read', 'rotate')),
    CONSTRAINT "runtime_app_secret_leases_status_check"
        CHECK ("status" IN ('active', 'used', 'expired', 'revoked', 'failed'))
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "runtime_app_secret_leases_scope_ref_status_idx"
    ON "runtime_app_secret_leases" ("organization_id", "service_id", "deployment_id", "secret_ref", "action", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_secret_leases_status_expires_idx"
    ON "runtime_app_secret_leases" ("status", "expires_at");
