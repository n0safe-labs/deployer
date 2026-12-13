-- 0151_authz_decisions.sql
-- C01: the bounded decision log behind the "why?" drawer.
--
-- ── BOUNDED, NOT APPEND-ONLY FOREVER ───────────────────────────────────────
-- The writer keeps the newest 5000 rows per insert transaction and deletes the
-- rest. This is deliberately not an audit trail (that table exists separately):
-- a decision log that grows without a ceiling is a disk and PII liability.
-- `actor_id` stores a REDACTED id; the service hashes the subject before insert.
--
-- The id primary key is the retention order; the explicit id index keeps the
-- `DELETE ... WHERE id <= cutoff` cheap on a restored table whose PK index may
-- be bloated. `at`/actor/permission indexes serve the admin reads.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Conditional DDL in the 0148 style, safe to re-run.

CREATE TABLE IF NOT EXISTS "authz_decisions" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "at" timestamp with time zone DEFAULT now() NOT NULL,
    "actor_kind" text NOT NULL,
    "actor_id" text NOT NULL,
    "actor_role" text,
    "permission" text NOT NULL,
    "resource" text NOT NULL,
    "action" text NOT NULL,
    "scope_kind" text NOT NULL,
    "scope_id" text,
    "decision" text NOT NULL,
    "mode" text NOT NULL,
    "enforced" boolean NOT NULL,
    "would_status" integer NOT NULL,
    "reason" text NOT NULL,
    "undeclared" boolean DEFAULT false NOT NULL,
    "correlation_id" text,
    CONSTRAINT "authz_decisions_decision_check"
        CHECK ("decision" IN ('allow', 'deny')),
    CONSTRAINT "authz_decisions_mode_check"
        CHECK ("mode" IN ('shadow', 'enforce'))
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "authz_decisions_at_idx"
    ON "authz_decisions" ("at" DESC);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "authz_decisions_actor_at_idx"
    ON "authz_decisions" ("actor_id", "at" DESC);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "authz_decisions_permission_at_idx"
    ON "authz_decisions" ("permission", "at" DESC);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "authz_decisions_retention_idx"
    ON "authz_decisions" ("id");
