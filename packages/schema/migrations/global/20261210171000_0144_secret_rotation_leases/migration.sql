-- 0144_secret_rotation_leases.sql
-- Scheduled secret rotation: policies, their run ledger, the leases of the
-- credentials they issue, and the single-row scheduler state.
--
-- These are PLATFORM operations rows, not tenant configuration: a policy names
-- the target with ids and carries the tenant so a system call can present
-- `x-organization-id`, but the tables themselves are owned by the runtime.
--
-- No plaintext credential is stored. `credential_ciphertext` is written through
-- the encryptedText codec (only an API key needs it); an environment variable
-- and a managed database password stay with their owners.

CREATE TABLE IF NOT EXISTS "secret_rotation_policies" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "name" text NOT NULL,
    "target_kind" text NOT NULL,
    "target_ref" jsonb NOT NULL,
    "interval_seconds" integer NOT NULL,
    "lease_ttl_seconds" integer DEFAULT 0 NOT NULL,
    "status" text DEFAULT 'active' NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "last_rotated_at" timestamp with time zone,
    "next_rotation_at" timestamp with time zone,
    "last_outcome" text,
    "unsupported_reason" text,
    "created_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    "row_version" integer DEFAULT 1 NOT NULL,
    CONSTRAINT "secret_rotation_policies_target_kind_check" CHECK ("target_kind" IN ('environment_variable', 'managed_database_user', 'api_key', 'provider_credential')),
    CONSTRAINT "secret_rotation_policies_status_check" CHECK ("status" IN ('active', 'paused', 'unsupported')),
    CONSTRAINT "secret_rotation_policies_interval_check" CHECK ("interval_seconds" > 0),
    CONSTRAINT "secret_rotation_policies_lease_ttl_check" CHECK ("lease_ttl_seconds" >= 0),
    CONSTRAINT "secret_rotation_policies_row_version_check" CHECK ("row_version" >= 1)
);
--> statement-breakpoint

-- The tick reads due policies by status + next_rotation_at; the target kind is
-- the filter an operator uses when looking for a class of credential.
CREATE INDEX IF NOT EXISTS "secret_rotation_policies_due_idx"
    ON "secret_rotation_policies" ("status", "next_rotation_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "secret_rotation_policies_target_idx"
    ON "secret_rotation_policies" ("target_kind");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "secret_leases" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "policy_id" uuid NOT NULL,
    "organization_id" text,
    "target_kind" text NOT NULL,
    "target_ref" jsonb NOT NULL,
    "status" text DEFAULT 'active' NOT NULL,
    "issued_at" timestamp with time zone DEFAULT now() NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "rotated_at" timestamp with time zone,
    "revoked_at" timestamp with time zone,
    "last_error" text,
    "credential_ciphertext" text,
    "revealed_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "secret_leases_status_check" CHECK ("status" IN ('active', 'expired', 'revoked', 'rotation_failed')),
    CONSTRAINT "secret_leases_policy_id_secret_rotation_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "public"."secret_rotation_policies"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "secret_leases_policy_expires_idx"
    ON "secret_leases" ("policy_id", "expires_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "secret_leases_status_idx"
    ON "secret_leases" ("status");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "secret_rotation_runs" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "policy_id" uuid NOT NULL,
    "lease_id" uuid,
    "status" text DEFAULT 'running' NOT NULL,
    "attempt" integer DEFAULT 1 NOT NULL,
    "started_at" timestamp with time zone DEFAULT now() NOT NULL,
    "finished_at" timestamp with time zone,
    "error" text,
    "detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "secret_rotation_runs_status_check" CHECK ("status" IN ('running', 'succeeded', 'failed', 'unsupported', 'skipped')),
    CONSTRAINT "secret_rotation_runs_policy_id_secret_rotation_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "public"."secret_rotation_policies"("id") ON DELETE cascade ON UPDATE no action,
    CONSTRAINT "secret_rotation_runs_lease_id_secret_leases_id_fk" FOREIGN KEY ("lease_id") REFERENCES "public"."secret_leases"("id") ON DELETE set null ON UPDATE no action
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "secret_rotation_runs_policy_created_idx"
    ON "secret_rotation_runs" ("policy_id", "created_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "secret_rotation_state" (
    "id" text PRIMARY KEY NOT NULL,
    "lease_owner" text,
    "lease_expires_at" timestamp with time zone,
    "last_tick_at" timestamp with time zone,
    "last_success_at" timestamp with time zone,
    "last_error" text,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

-- The singleton row the leader lease is taken on. A fresh install has one and
-- every replica contends for it; an install that already has it is untouched.
INSERT INTO "secret_rotation_state" ("id")
VALUES ('default')
ON CONFLICT ("id") DO NOTHING;
