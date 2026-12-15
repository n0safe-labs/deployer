-- 0239_workload_credentials.sql
-- F01: workload credential lifecycle — hash + claims metadata projection.
-- See packages/schema/src/global/runtime/workload-token.ts, which declares the
-- same table, columns and indexes.
--
-- ── WHY NO PLAINTEXT TOKEN ──────────────────────────────────────────────────
-- Only the sha256 token hash and claims metadata are persisted; the bearer
-- token is returned to the deployment once and never stored. Retiring rows
-- carry `overlap_expires_at` (rotation overlap <= 72h); revoked rows carry
-- `revoked_at`.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- Every object is created conditionally, so a restored volume that kept the
-- DDL but lost the migration journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "workload_credentials" (
    "credential_id" text PRIMARY KEY NOT NULL,
    "token_hash" text NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" text NOT NULL,
    "workload_id" text NOT NULL,
    "service_id" text NOT NULL,
    "deployment_id" text NOT NULL,
    "environment" text NOT NULL,
    "node_id" text NOT NULL,
    "scopes" jsonb NOT NULL,
    "status" text DEFAULT 'active' NOT NULL,
    "generation" integer NOT NULL,
    "issued_at" timestamp with time zone NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "rotated_from" text,
    "overlap_expires_at" timestamp with time zone,
    "revoked_at" timestamp with time zone,
    "created_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "workload_credentials_status_check"
        CHECK ("status" IN ('active', 'retiring', 'revoked')),
    CONSTRAINT "workload_credentials_generation_check"
        CHECK ("generation" >= 1)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "workload_credentials_token_hash_uq"
    ON "workload_credentials" ("token_hash");
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "workload_credentials_active_workload_uq"
    ON "workload_credentials" ("workload_id")
    WHERE "status" = 'active';
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "workload_credentials_workload_status_idx"
    ON "workload_credentials" ("workload_id", "status");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "workload_credentials_node_status_idx"
    ON "workload_credentials" ("node_id", "status");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "workload_credentials_deployment_idx"
    ON "workload_credentials" ("deployment_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "workload_credentials_expires_idx"
    ON "workload_credentials" ("expires_at");
