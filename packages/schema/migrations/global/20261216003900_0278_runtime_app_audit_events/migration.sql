-- 0278_runtime_app_audit_events.sql
-- G03: runtime-app service audit trail (storage, database, secrets actions).
--
-- One row is an append-only audit event emitted when a workload or service
-- exercise a credential/secret/storage/database operation. The row names the
-- action, resource and outcome, and carries correlation ids; it NEVER carries
-- secret material. Outcome is constrained so queries never meet an unknown
-- lifecycle value.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- Table, constraints and indexes are created conditionally so a restored
-- volume that kept the DDL but lost the migration journal can re-run this
-- safely.

CREATE TABLE IF NOT EXISTS "runtime_app_audit_events" (
    "id" bigserial PRIMARY KEY,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "environment_id" uuid,
    "environment" text,
    "service_id" uuid,
    "deployment_id" text,
    "workload_id" text,
    "action" text NOT NULL,
    "resource_type" text NOT NULL,
    "resource_id" text,
    "outcome" text NOT NULL,
    "reason" text,
    "request_id" text,
    "traceparent" text,
    "lease_id" uuid,
    "metadata" jsonb,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_audit_events_outcome_check"
        CHECK ("outcome" IN ('allowed', 'denied', 'failed'))
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "runtime_app_audit_events_org_created_idx"
    ON "runtime_app_audit_events" ("organization_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_audit_events_service_created_idx"
    ON "runtime_app_audit_events" ("service_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_audit_events_action_created_idx"
    ON "runtime_app_audit_events" ("action", "created_at" DESC);
