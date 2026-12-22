-- 0354_database_connectors.sql
-- H08 feature 2: external database connector definitions and their read-only query
-- history/audit ledger.
--
-- Idempotent on purpose: a restored volume that kept the DDL but lost the migration
-- journal re-runs every statement safely.
--
-- ── SECRETS ───────────────────────────────────────────────────────────────────
-- "password_sealed" is written and read through the schema's encryptedText codec,
-- so the column at rest is ciphertext. No read model selects it: list/get/update
-- answers expose "has_secret" only (the repository derives it with
-- password_sealed IS NOT NULL), and the internal credential read is the single
-- query that selects and decrypts the value for the driver port.
--
-- ── TENANT AND PROJECT SCOPE ──────────────────────────────────────────────────
-- organization_id is the plain-text tenant key used by every repository query.
-- project_id is an optional soft reference: the project table is another service's
-- table, so there is deliberately no cross-service FK/cascade. The service accepts
-- a projectId filter only inside the current organization's connector set.
--
-- ── HISTORY AS AUDIT EVIDENCE ─────────────────────────────────────────────────
-- Every query attempt, including read-only refusals and driver failures, appends a
-- row. Only the bounded, redacted SQL text is stored (string/dollar literals and
-- comments removed), and error reasons are bounded and credential-free. Rows are
-- cascaded with their connector.

CREATE TABLE IF NOT EXISTS "database_connectors" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "name" text NOT NULL,
    "dialect" text NOT NULL,
    "host" text,
    "port" integer,
    "database" text NOT NULL,
    "username" text,
    "ssl_mode" text DEFAULT 'prefer' NOT NULL,
    "options" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "password_sealed" text,
    "status" text DEFAULT 'untested' NOT NULL,
    "last_tested_at" timestamp with time zone,
    "last_test_result" text,
    "last_test_reason" text,
    "created_by" text,
    "updated_by" text,
    "row_version" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "database_connectors_dialect_check" CHECK ("dialect" IN ('postgres', 'mysql', 'sqlite')),
    CONSTRAINT "database_connectors_ssl_mode_check" CHECK ("ssl_mode" IN ('disable', 'prefer', 'require', 'verify-ca', 'verify-full')),
    CONSTRAINT "database_connectors_status_check" CHECK ("status" IN ('untested', 'ok', 'failed')),
    CONSTRAINT "database_connectors_last_test_result_check" CHECK ("last_test_result" IS NULL OR "last_test_result" IN ('ok', 'failed')),
    CONSTRAINT "database_connectors_status_result_check" CHECK (
        ("status" = 'untested' AND "last_test_result" IS NULL)
        OR ("status" = 'ok' AND "last_test_result" = 'ok')
        OR ("status" = 'failed' AND "last_test_result" = 'failed')
    ),
    CONSTRAINT "database_connectors_name_check" CHECK (char_length("name") BETWEEN 1 AND 120),
    CONSTRAINT "database_connectors_database_check" CHECK (char_length("database") BETWEEN 1 AND 1024),
    CONSTRAINT "database_connectors_port_check" CHECK ("port" IS NULL OR ("port" BETWEEN 1 AND 65535)),
    CONSTRAINT "database_connectors_options_object_check" CHECK (jsonb_typeof("options") = 'object'),
    CONSTRAINT "database_connectors_last_test_reason_check" CHECK ("last_test_reason" IS NULL OR char_length("last_test_reason") <= 1024),
    CONSTRAINT "database_connectors_row_version_check" CHECK ("row_version" >= 1)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "database_connectors_org_name_uidx"
    ON "database_connectors" ("organization_id", "name");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "database_connectors_org_project_idx"
    ON "database_connectors" ("organization_id", "project_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "database_connectors_org_dialect_status_idx"
    ON "database_connectors" ("organization_id", "dialect", "status");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "database_connector_queries" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "connector_id" uuid NOT NULL,
    "organization_id" text NOT NULL,
    "actor_id" text NOT NULL,
    "sql_text" text NOT NULL,
    "row_count" integer,
    "duration_ms" integer DEFAULT 0 NOT NULL,
    "status" text NOT NULL,
    "error" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "database_connector_queries_connector_id_database_connectors_id_fk"
        FOREIGN KEY ("connector_id") REFERENCES "database_connectors"("id") ON DELETE CASCADE,
    CONSTRAINT "database_connector_queries_status_check" CHECK ("status" IN ('ok', 'refused', 'failed', 'error')),
    CONSTRAINT "database_connector_queries_row_count_check" CHECK ("row_count" IS NULL OR "row_count" >= 0),
    CONSTRAINT "database_connector_queries_duration_ms_check" CHECK ("duration_ms" >= 0),
    CONSTRAINT "database_connector_queries_sql_text_check" CHECK (char_length("sql_text") <= 4096),
    CONSTRAINT "database_connector_queries_error_check" CHECK ("error" IS NULL OR char_length("error") <= 1024),
    CONSTRAINT "database_connector_queries_actor_id_check" CHECK (char_length("actor_id") BETWEEN 1 AND 200)
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "database_connector_queries_connector_created_idx"
    ON "database_connector_queries" ("connector_id", "created_at" DESC);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "database_connector_queries_org_created_idx"
    ON "database_connector_queries" ("organization_id", "created_at" DESC);
