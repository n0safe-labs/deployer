-- 0170_database_operations.sql
-- C08 slot 0170: the managed-database lifecycle ledger.
--
-- One row per operator-visible action (create, resize, engine upgrade, backup,
-- restore, credential rotation, delete). The row is written BEFORE the side
-- effect and closed after it, so an interrupted action leaves evidence instead
-- of an unexplained state.
--
-- `database_id` is ON DELETE SET NULL because the operation row OUTLIVES the
-- database it deletes: a delete must not cascade its own audit trail away.
-- `database_name` is a snapshot for the same reason. The one-shot delete
-- confirmation token is stored only as its SHA-256.
--
-- Hand-written and idempotent (no journal): re-running it is a no-op.

DO $$
BEGIN
    CREATE TYPE "database_operation_kind" AS ENUM (
        'create',
        'resize',
        'upgrade_engine',
        'backup',
        'restore',
        'rotate_credentials',
        'delete'
    );
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
    CREATE TYPE "database_operation_status" AS ENUM (
        'pending',
        'running',
        'succeeded',
        'failed',
        'refused'
    );
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "database_operations" (
    "id"                      uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "project_id"              uuid NOT NULL,
    "database_id"             uuid REFERENCES "managed_databases" ("id") ON DELETE SET NULL,
    "service_id"              uuid,
    "database_name"           text NOT NULL,
    "kind"                    "database_operation_kind" NOT NULL,
    "status"                  "database_operation_status" DEFAULT 'pending' NOT NULL,
    "actor"                   text,
    "idempotency_key"         text,
    "attempt"                 integer DEFAULT 0 NOT NULL,
    "confirmation_token_hash" text,
    "confirmation_expires_at" timestamp with time zone,
    "params"                  jsonb,
    "result"                  jsonb,
    "error_code"              text,
    "error"                   text,
    "started_at"              timestamp with time zone,
    "finished_at"             timestamp with time zone,
    "created_at"              timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at"              timestamp with time zone DEFAULT now() NOT NULL
);

-- A retried action carrying the same client key is one row. NULLS DISTINCT
-- (the default) keeps rows without a key independent of each other.
CREATE UNIQUE INDEX IF NOT EXISTS "database_operations_database_idempotency_uidx"
    ON "database_operations" ("database_id", "idempotency_key");

-- The history read is "newest first, scoped to one database/project", and the
-- sweeper looks at one status at a time.
CREATE INDEX IF NOT EXISTS "database_operations_database_created_idx"
    ON "database_operations" ("database_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "database_operations_project_created_idx"
    ON "database_operations" ("project_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "database_operations_status_created_idx"
    ON "database_operations" ("status", "created_at");

ALTER TABLE "managed_databases"
    ADD COLUMN IF NOT EXISTS "cpu_limit_millicores" integer;
ALTER TABLE "managed_databases"
    ADD COLUMN IF NOT EXISTS "memory_limit_mb" integer;
