-- 0137_retention_policies_legal_holds.sql
-- Compliance: configurable retention for the three stored trails, legal holds that
-- override a prune, and the ledger of every enforcement attempt.
--
-- ── WHY RETENTION IS A ROW, NOT AN ENVIRONMENT VARIABLE ───────────────────
-- `PLATFORM_AUDIT_RETENTION_DAYS` was the first switch because there was one
-- trail and one process. There are now three trails (platform audit, auth audit,
-- runtime logs) read by three services, and an operator changing a window must
-- not need a deploy. ONE row per scope is the policy; the environment variables
-- remain as bootstrapping fallbacks for a row that is absent, never as an
-- override of a stored row.
--
-- ── WHY `max_rows` IS NULLABLE AND ONLY runtime_logs USES IT ─────────────
-- The two audit trails are ordered evidence: a row cap is not a retention
-- policy, it is a bounded prune batch (the code already caps one prune at
-- 10,000 rows). Runtime logs are high-volume operational text, so the store is
-- additionally bounded by a row count. `NULL` means "no row cap", which is the
-- honest value for the audit scopes rather than a magic number.
--
-- ── WHY LEGAL HOLDS ARE SEPARATE FROM THE POLICY ─────────────────────────
-- A hold is an evidentiary promise about specific events (an actor, a resource,
-- a project, or an explicit time window), not a change to the retention window.
-- Releasing it must not require remembering the previous policy, and a hold must
-- survive a policy being shortened. The subject CHECK makes a blanket hold
-- explicit: at least one of actor/resource/project must be named.
--
-- ── WHY A RUN LEDGER ─────────────────────────────────────────────────────
-- "Retention is configured" and "retention actually ran" are different facts.
-- Every enforcement attempt writes a row, including a failure; the status
-- endpoint reads the newest row and the newest failed row. A silent no-op is
-- indistinguishable from a healthy prune without this table.
--
-- These are PLATFORM rows: no `organization_id`. They describe the platform's
-- own evidence, not a tenant's data.

CREATE TABLE IF NOT EXISTS "retention_policies" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "scope" text NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "retention_days" integer NOT NULL,
    "max_rows" integer,
    "updated_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "retention_policies_scope_check"
        CHECK ("scope" IN ('platform_audit', 'auth_audit', 'runtime_logs')),
    CONSTRAINT "retention_policies_retention_days_check"
        CHECK ("retention_days" > 0),
    CONSTRAINT "retention_policies_max_rows_check"
        CHECK ("max_rows" IS NULL OR "max_rows" > 0)
);
--> statement-breakpoint

-- ONE policy per scope. The seed below and the PUT endpoint both key on this.
CREATE UNIQUE INDEX IF NOT EXISTS "retention_policies_scope_key"
    ON "retention_policies" ("scope");
--> statement-breakpoint

-- The current production defaults. `ON CONFLICT DO NOTHING` makes a re-run of
-- this migration (or a later edit to a default) leave an operator's row alone:
-- the stored policy always wins over the seed.
INSERT INTO "retention_policies"
    ("scope", "enabled", "retention_days", "max_rows", "updated_by")
VALUES
    ('platform_audit', true, 365, NULL, 'system'),
    ('auth_audit', true, 365, NULL, 'system'),
    ('runtime_logs', true, 7, 200000, 'system')
ON CONFLICT ("scope") DO NOTHING;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "audit_legal_holds" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "scope" text NOT NULL,
    "actor_user_id" text,
    "resource_type" text,
    "resource_id" text,
    "project_id" text,
    "window_from" timestamp with time zone,
    "window_to" timestamp with time zone,
    "reason" text NOT NULL,
    "created_by" text NOT NULL,
    "released_by" text,
    "released_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "audit_legal_holds_scope_check"
        CHECK ("scope" IN ('platform_audit', 'auth_audit')),
    -- A hold that names nothing would freeze every event in the scope. It is a
    -- legitimate request, but it must be explicit: name an actor, a resource or
    -- a project. The service enforces the same rule before insert.
    CONSTRAINT "audit_legal_holds_subject_check"
        CHECK (
            "actor_user_id" IS NOT NULL
            OR "resource_id" IS NOT NULL
            OR "project_id" IS NOT NULL
        ),
    CONSTRAINT "audit_legal_holds_window_check"
        CHECK (
            "window_from" IS NULL
            OR "window_to" IS NULL
            OR "window_to" >= "window_from"
        ),
    CONSTRAINT "audit_legal_holds_release_check"
        CHECK ("released_at" IS NULL OR "released_by" IS NOT NULL),
    CONSTRAINT "audit_legal_holds_reason_check"
        CHECK (length(btrim("reason")) > 0)
);
--> statement-breakpoint

-- The prune predicate reads active holds of one scope.
CREATE INDEX IF NOT EXISTS "audit_legal_holds_scope_released_idx"
    ON "audit_legal_holds" ("scope", "released_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "audit_legal_holds_actor_idx"
    ON "audit_legal_holds" ("actor_user_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "audit_legal_holds_resource_idx"
    ON "audit_legal_holds" ("resource_type", "resource_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "retention_enforcement_runs" (
    "id" bigserial PRIMARY KEY,
    "scope" text NOT NULL,
    "trigger" text NOT NULL,
    "status" text NOT NULL,
    "cutoff" timestamp with time zone,
    "eligible" bigint,
    "deleted" bigint,
    "blocked_by_hold" bigint,
    "checkpoint_id" bigint,
    "error" text,
    "started_at" timestamp with time zone NOT NULL,
    "finished_at" timestamp with time zone,
    CONSTRAINT "retention_enforcement_runs_scope_check"
        CHECK ("scope" IN ('platform_audit', 'auth_audit', 'runtime_logs')),
    CONSTRAINT "retention_enforcement_runs_trigger_check"
        CHECK ("trigger" IN ('scheduled', 'manual')),
    CONSTRAINT "retention_enforcement_runs_status_check"
        CHECK ("status" IN ('succeeded', 'failed', 'partial'))
);
--> statement-breakpoint

-- The status endpoint asks for the newest run and the newest failure of one
-- scope; both reads are covered by this index.
CREATE INDEX IF NOT EXISTS "retention_enforcement_runs_scope_started_idx"
    ON "retention_enforcement_runs" ("scope", "started_at");
--> statement-breakpoint
