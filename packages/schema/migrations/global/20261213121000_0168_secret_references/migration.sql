-- 0168_secret_references.sql
-- C07 — named `secret://<name>` bindings for `deployer.yaml`.
--
-- ── WHAT THIS TABLE IS ─────────────────────────────────────────────────────
-- A project-scoped registry: a stable NAME (what the manifest writes) maps to
-- one sealed `environment_variables` row. There is NO value column, ever — the
-- codec on `environment_variables.value` remains the only store of the value.
-- `environment_id`/`variable_id` cascade, so losing the target row cannot leave
-- a reference that claims the secret still exists.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Conditional DDL in the 0148/0152 style, safe to re-run on a restored volume.
-- The unique `(project_id, name)` contract is stated once, not implied by the
-- service that resolves the name.

CREATE TABLE IF NOT EXISTS "secret_references" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "project_id" uuid NOT NULL,
    "environment_id" uuid NOT NULL,
    "variable_id" uuid NOT NULL,
    "name" text NOT NULL,
    "description" text,
    "created_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "secret_references_project_id_fk"
        FOREIGN KEY ("project_id") REFERENCES "projects"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "secret_references_environment_id_fk"
        FOREIGN KEY ("environment_id") REFERENCES "environments"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "secret_references_variable_id_fk"
        FOREIGN KEY ("variable_id") REFERENCES "environment_variables"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "secret_references_created_by_fk"
        FOREIGN KEY ("created_by") REFERENCES "user"("id")
        ON DELETE SET NULL ON UPDATE NO ACTION
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "secret_references_project_name_uidx"
    ON "secret_references" ("project_id", "name");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "secret_references_environment_idx"
    ON "secret_references" ("environment_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "secret_references_variable_idx"
    ON "secret_references" ("variable_id");
