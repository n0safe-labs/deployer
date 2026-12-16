-- 0288_workload_credential_lifecycle.sql
-- G05 Feature 1: multi-node workload credentials, renewal/rotation overlap and
-- operator audit ledger.
--
-- Extends `workload_credentials` with the explicit target node set, the
-- renewal/rotation/revocation audit metadata and `environment_id` (so BFF
-- operator rotation can re-mint the same environment-scoped token claims).
-- Adds `workload_credential_events` (feature audit ledger) and
-- `workload_credential_node_syncs` (per-target-node projection sync state).
-- Neither table stores plaintext tokens; only hashes and metadata.

ALTER TABLE "workload_credentials"
    ADD COLUMN IF NOT EXISTS "target_node_ids" jsonb;
--> statement-breakpoint
ALTER TABLE "workload_credentials"
    ADD COLUMN IF NOT EXISTS "environment_id" text;
--> statement-breakpoint
ALTER TABLE "workload_credentials"
    ADD COLUMN IF NOT EXISTS "renewed_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "workload_credentials"
    ADD COLUMN IF NOT EXISTS "rotation_reason" text;
--> statement-breakpoint
ALTER TABLE "workload_credentials"
    ADD COLUMN IF NOT EXISTS "revoked_by" text;
--> statement-breakpoint
ALTER TABLE "workload_credentials"
    ADD COLUMN IF NOT EXISTS "revoke_reason" text;
--> statement-breakpoint
ALTER TABLE "workload_credentials"
    ADD COLUMN IF NOT EXISTS "audit_request_id" text;
--> statement-breakpoint

-- Backfill existing single-node rows: the legacy node_id is the one-element
-- target node set.
UPDATE "workload_credentials"
SET "target_node_ids" = jsonb_build_array("node_id")
WHERE "target_node_ids" IS NULL
   OR jsonb_typeof("target_node_ids") <> 'array'
   OR jsonb_array_length("target_node_ids") = 0;
--> statement-breakpoint

-- Old code paths insert without target_node_ids; the trigger fills the legacy
-- single-node target before NOT NULL / CHECK are evaluated.
CREATE OR REPLACE FUNCTION "workload_credentials_fill_target_nodes"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW."target_node_ids" IS NULL
       OR jsonb_typeof(NEW."target_node_ids") <> 'array'
       OR jsonb_array_length(NEW."target_node_ids") = 0 THEN
        NEW."target_node_ids" := jsonb_build_array(NEW."node_id");
    END IF;
    RETURN NEW;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "workload_credentials_fill_target_nodes_trg" ON "workload_credentials";
--> statement-breakpoint
CREATE TRIGGER "workload_credentials_fill_target_nodes_trg"
    BEFORE INSERT ON "workload_credentials"
    FOR EACH ROW
    EXECUTE FUNCTION "workload_credentials_fill_target_nodes"();
--> statement-breakpoint

ALTER TABLE "workload_credentials"
    ALTER COLUMN "target_node_ids" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "workload_credentials"
    DROP CONSTRAINT IF EXISTS "workload_credentials_target_node_ids_check";
--> statement-breakpoint
ALTER TABLE "workload_credentials"
    ADD CONSTRAINT "workload_credentials_target_node_ids_check"
    CHECK (
        jsonb_typeof("target_node_ids") = 'array'
        AND jsonb_array_length("target_node_ids") > 0
    );
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "workload_credentials_org_deployment_idx"
    ON "workload_credentials" ("organization_id", "deployment_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "workload_credentials_target_nodes_gin_idx"
    ON "workload_credentials" USING gin ("target_node_ids" jsonb_path_ops);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "workload_credential_events" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "credential_id" text NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" text,
    "deployment_id" text,
    "service_id" text,
    "node_id" text,
    "event_type" text NOT NULL,
    "actor" text,
    "reason" text,
    "generation" integer NOT NULL,
    "metadata" jsonb,
    "audit_request_id" text,
    "occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "workload_credential_events_type_check"
        CHECK ("event_type" IN ('issued', 'rotated', 'renewed', 'revoked', 'synced', 'sync_failed')),
    CONSTRAINT "workload_credential_events_generation_check"
        CHECK ("generation" >= 1)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "workload_credential_events_credential_occurred_idx"
    ON "workload_credential_events" ("credential_id", "occurred_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "workload_credential_events_org_occurred_idx"
    ON "workload_credential_events" ("organization_id", "occurred_at" DESC);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "workload_credential_node_syncs" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "credential_id" text NOT NULL,
    "organization_id" text NOT NULL,
    "node_id" text NOT NULL,
    "target_node_id" text NOT NULL,
    "status" text DEFAULT 'pending' NOT NULL,
    "generation" integer NOT NULL,
    "synced_at" timestamp with time zone,
    "error" text,
    "attempt" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "workload_credential_node_syncs_status_check"
        CHECK ("status" IN ('synced', 'failed', 'pending')),
    CONSTRAINT "workload_credential_node_syncs_generation_check"
        CHECK ("generation" >= 1),
    CONSTRAINT "workload_credential_node_syncs_attempt_check"
        CHECK ("attempt" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "workload_credential_node_syncs_credential_node_uq"
    ON "workload_credential_node_syncs" ("credential_id", "node_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "workload_credential_node_syncs_org_status_idx"
    ON "workload_credential_node_syncs" ("organization_id", "status");
