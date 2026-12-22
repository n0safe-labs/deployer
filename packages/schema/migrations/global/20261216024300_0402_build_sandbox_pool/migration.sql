-- 0402_build_sandbox_pool.sql
-- I07 F5: isolated build sandbox pool (rootless BuildKit builders, leased build
-- jobs and signed build attestations). Builders are a `builder` member kind and
-- never carry control-plane credentials or the platform Docker socket.
-- Idempotent for restored volumes.

CREATE TABLE IF NOT EXISTS "build_workers" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "node_id" text NOT NULL,
    "member_kind" text DEFAULT 'builder' NOT NULL,
    "display_name" text,
    "capabilities" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "status" text DEFAULT 'offline' NOT NULL,
    "rootless" boolean DEFAULT true NOT NULL,
    "buildkit_version" text,
    "endpoint" text,
    "labels" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "max_jobs" integer DEFAULT 1 NOT NULL,
    "active_jobs" integer DEFAULT 0 NOT NULL,
    "last_heartbeat_at" timestamptz,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    "updated_at" timestamptz DEFAULT now() NOT NULL,
    "row_version" integer DEFAULT 1 NOT NULL,
    CONSTRAINT "build_workers_member_kind_check"
        CHECK ("member_kind" = 'builder'),
    CONSTRAINT "build_workers_status_check"
        CHECK ("status" IN ('online', 'draining', 'offline', 'revoked')),
    CONSTRAINT "build_workers_rootless_check"
        CHECK ("rootless" = true),
    CONSTRAINT "build_workers_max_jobs_check"
        CHECK ("max_jobs" >= 1 AND "max_jobs" <= 64),
    CONSTRAINT "build_workers_active_jobs_check"
        CHECK ("active_jobs" >= 0 AND "active_jobs" <= "max_jobs"),
    CONSTRAINT "build_workers_capabilities_check"
        CHECK (jsonb_typeof("capabilities") = 'array' AND jsonb_array_length("capabilities") <= 32),
    CONSTRAINT "build_workers_labels_check"
        CHECK (jsonb_typeof("labels") = 'object'),
    CONSTRAINT "build_workers_node_id_check"
        CHECK (char_length("node_id") >= 1 AND char_length("node_id") <= 128),
    CONSTRAINT "build_workers_row_version_check"
        CHECK ("row_version" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "build_workers_org_node_uidx"
    ON "build_workers" ("organization_id", "node_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "build_workers_org_status_idx"
    ON "build_workers" ("organization_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "build_workers_capabilities_gin_idx"
    ON "build_workers" USING gin ("capabilities");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "build_sandbox_jobs" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "build_attempt_id" text NOT NULL,
    "service_id" text,
    "deployment_id" text,
    "worker_id" uuid,
    "status" text DEFAULT 'queued' NOT NULL,
    "priority" integer DEFAULT 0 NOT NULL,
    "payload" jsonb NOT NULL,
    "egress_policy" jsonb NOT NULL,
    "lease_owner" text,
    "lease_expires_at" timestamptz,
    "attempts" integer DEFAULT 0 NOT NULL,
    "result" jsonb,
    "error_code" text,
    "error_message" text,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    "updated_at" timestamptz DEFAULT now() NOT NULL,
    "row_version" integer DEFAULT 1 NOT NULL,
    CONSTRAINT "build_sandbox_jobs_status_check"
        CHECK ("status" IN ('queued', 'dispatched', 'running', 'succeeded', 'failed', 'cancelled')),
    CONSTRAINT "build_sandbox_jobs_priority_check"
        CHECK ("priority" >= -1000 AND "priority" <= 1000),
    CONSTRAINT "build_sandbox_jobs_attempts_check"
        CHECK ("attempts" >= 0),
    CONSTRAINT "build_sandbox_jobs_payload_check"
        CHECK (jsonb_typeof("payload") = 'object'),
    CONSTRAINT "build_sandbox_jobs_egress_policy_check"
        CHECK (jsonb_typeof("egress_policy") = 'object'),
    CONSTRAINT "build_sandbox_jobs_lease_check"
        CHECK (("lease_owner" IS NULL AND "lease_expires_at" IS NULL) OR ("lease_owner" IS NOT NULL AND "lease_expires_at" IS NOT NULL)),
    CONSTRAINT "build_sandbox_jobs_row_version_check"
        CHECK ("row_version" >= 1),
    CONSTRAINT "build_sandbox_jobs_worker_id_fk"
        FOREIGN KEY ("worker_id") REFERENCES "build_workers"("id") ON DELETE SET NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "build_sandbox_jobs_org_attempt_uidx"
    ON "build_sandbox_jobs" ("organization_id", "build_attempt_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "build_sandbox_jobs_org_status_created_idx"
    ON "build_sandbox_jobs" ("organization_id", "status", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "build_attestations" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "job_id" uuid NOT NULL,
    "build_attempt_id" text NOT NULL,
    "statement" jsonb NOT NULL,
    "statement_hash" text NOT NULL,
    "signer_key_id" text NOT NULL,
    "signer_public_key" text NOT NULL,
    "signature" text NOT NULL,
    "verified" boolean DEFAULT false NOT NULL,
    "signed_at" timestamptz NOT NULL,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "build_attestations_statement_hash_check"
        CHECK ("statement_hash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "build_attestations_statement_check"
        CHECK (jsonb_typeof("statement") = 'object'),
    CONSTRAINT "build_attestations_signer_key_id_check"
        CHECK (char_length("signer_key_id") >= 1 AND char_length("signer_key_id") <= 256),
    CONSTRAINT "build_attestations_signer_public_key_check"
        CHECK (char_length("signer_public_key") >= 1 AND char_length("signer_public_key") <= 4096),
    CONSTRAINT "build_attestations_signature_check"
        CHECK (char_length("signature") >= 1 AND char_length("signature") <= 2048),
    CONSTRAINT "build_attestations_job_id_fk"
        FOREIGN KEY ("job_id") REFERENCES "build_sandbox_jobs"("id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "build_attestations_job_uidx"
    ON "build_attestations" ("job_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "build_attestations_org_created_idx"
    ON "build_attestations" ("organization_id", "created_at");
