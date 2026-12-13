-- 0167_declarative_plans.sql
-- C07 — durable history for the declarative plan/apply surface.
--
-- ── WHAT THIS TABLE IS ─────────────────────────────────────────────────────
-- One row per plan or apply run: the two hashes (manifest and diff), the hash an
-- apply was checked against, the machine-readable summary/diagnostics/changes,
-- and the secret REFERENCES the run touched. `refused` records a stale-plan
-- refusal as its own status, so "the state moved between plan and apply" is
-- visible in the history instead of being retried until it looks successful.
--
-- ── SECRETS ────────────────────────────────────────────────────────────────
-- `secret_references` holds `{ name, ref, hash, present }` only. `hash` is the
-- SHA-256 of the value at plan time; no value or ciphertext is copied here. The
-- value still lives, sealed, in `environment_variables`.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Conditional DDL in the 0148/0152 style, safe to re-run on a restored volume.

CREATE TABLE IF NOT EXISTS "declarative_plans" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "project_id" uuid NOT NULL,
    "actor_id" text,
    "operation" text NOT NULL,
    "status" text NOT NULL,
    "manifest_hash" text NOT NULL,
    "plan_hash" text NOT NULL,
    "expected_plan_hash" text,
    "summary" jsonb NOT NULL,
    "changes" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "diagnostics" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "secret_references" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "declarative_plans_project_id_fk"
        FOREIGN KEY ("project_id") REFERENCES "projects"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "declarative_plans_actor_id_fk"
        FOREIGN KEY ("actor_id") REFERENCES "user"("id")
        ON DELETE SET NULL ON UPDATE NO ACTION,
    CONSTRAINT "declarative_plans_operation_check"
        CHECK ("operation" IN ('plan', 'apply')),
    CONSTRAINT "declarative_plans_status_check"
        CHECK ("status" IN ('planned', 'running', 'applied', 'refused', 'failed'))
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "declarative_plans_project_created_idx"
    ON "declarative_plans" ("project_id", "created_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "declarative_plans_plan_hash_idx"
    ON "declarative_plans" ("plan_hash");
