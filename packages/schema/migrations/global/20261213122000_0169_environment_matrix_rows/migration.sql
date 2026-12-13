-- 0169_environment_matrix_rows.sql
-- C07 — the SHAPE of a matrix key per environment, never its value.
--
-- ── WHAT THIS TABLE IS ─────────────────────────────────────────────────────
-- The declaration behind the environment variable matrix: scope, required, value
-- type, allowed values and the optional `secret://` binding for one key in one
-- environment. Presence and value hashes are read from `environment_variables`
-- (plaintext cells) or `secret_references` (secret cells); neither is copied
-- here. `secret_ref` is a NAME, so this table can be read for the grid without
-- revealing a credential.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Conditional DDL in the 0148/0152 style, safe to re-run on a restored volume.

CREATE TABLE IF NOT EXISTS "environment_matrix_rows" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "project_id" uuid NOT NULL,
    "environment_id" uuid NOT NULL,
    "key" text NOT NULL,
    "scope" text DEFAULT 'runtime' NOT NULL,
    "required" boolean DEFAULT false NOT NULL,
    "value_type" text DEFAULT 'string' NOT NULL,
    "allowed_values" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "secret_ref" text,
    "description" text,
    "created_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "environment_matrix_rows_project_id_fk"
        FOREIGN KEY ("project_id") REFERENCES "projects"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "environment_matrix_rows_environment_id_fk"
        FOREIGN KEY ("environment_id") REFERENCES "environments"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "environment_matrix_rows_created_by_fk"
        FOREIGN KEY ("created_by") REFERENCES "user"("id")
        ON DELETE SET NULL ON UPDATE NO ACTION,
    CONSTRAINT "environment_matrix_rows_scope_check"
        CHECK ("scope" IN ('runtime', 'build', 'both')),
    CONSTRAINT "environment_matrix_rows_value_type_check"
        CHECK ("value_type" IN ('string', 'number', 'boolean', 'url'))
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "environment_matrix_rows_environment_key_uidx"
    ON "environment_matrix_rows" ("environment_id", "key");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "environment_matrix_rows_project_idx"
    ON "environment_matrix_rows" ("project_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "environment_matrix_rows_environment_idx"
    ON "environment_matrix_rows" ("environment_id");
