-- 0143_runbooks.sql
-- B09: executable runbooks — curated ordered actions with real adapters,
-- approvals, dry-run, per-action outcomes/retries and an append-only audit
-- trail.
--
-- ── WHY SIX TABLES ─────────────────────────────────────────────────────────
-- `runbooks` is the trigger + policy, `runbook_actions` its ordered actions.
-- `runbook_runs` is one execution (written BEFORE the first side effect),
-- `runbook_action_runs` the outcome of one action inside it, `runbook_approvals`
-- the gate a run may have to pass, and `runbook_events` the audit trail. Keeping
-- the execution rows separate is what lets a run be `partial`: some actions
-- succeeded, some failed, and the aggregate says so instead of claiming success.
--
-- ── WHY EVERY OUTCOME COLUMN IS NULLABLE BUT WRITTEN ───────────────────────
-- `runbook_action_runs.outcome` is null only while the action is pending or
-- running. A finished row always carries a typed outcome (succeeded, failed,
-- unsupported or dry_run) plus the attempt log; the executor refuses to
-- aggregate a run from a missing outcome.
--
-- ── WHY `summary->>'scheduledFor'` IS THE SLOT KEY ─────────────────────────
-- The schedule clock fires one slot and records it on the run. The repository
-- checks that key before firing, so a retried cycle after a write failure cannot
-- run the same slot twice. There is no catch-up: a slot missed while the
-- process was down is consumed by the next anchor, not replayed.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Every object is created conditionally, so a restored volume that still has the
-- DDL but lost the migration journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "runbooks" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" text,
    "service_id" uuid,
    "name" text NOT NULL,
    "description" text DEFAULT '' NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "trigger_kind" text NOT NULL,
    "trigger_config" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "approval_required" boolean DEFAULT false NOT NULL,
    "approver_user_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "dry_run_default" boolean DEFAULT false NOT NULL,
    "retry_limit" integer DEFAULT 0 NOT NULL,
    "timeout_seconds" integer DEFAULT 300 NOT NULL,
    "row_version" integer DEFAULT 1 NOT NULL,
    "created_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runbooks_service_id_services_id_fk"
        FOREIGN KEY ("service_id") REFERENCES "services"("id")
        ON DELETE CASCADE,
    CONSTRAINT "runbooks_trigger_kind_check"
        CHECK ("trigger_kind" IN ('manual', 'alert', 'incident', 'schedule')),
    CONSTRAINT "runbooks_retry_limit_check"
        CHECK ("retry_limit" >= 0 AND "retry_limit" <= 20),
    CONSTRAINT "runbooks_timeout_seconds_check"
        CHECK ("timeout_seconds" >= 1 AND "timeout_seconds" <= 86400),
    CONSTRAINT "runbooks_row_version_check"
        CHECK ("row_version" >= 1)
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "runbooks_org_created_idx"
    ON "runbooks" ("organization_id", "created_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "runbooks_project_idx"
    ON "runbooks" ("project_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "runbooks_service_idx"
    ON "runbooks" ("service_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "runbooks_trigger_enabled_idx"
    ON "runbooks" ("trigger_kind", "enabled");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "runbook_actions" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "runbook_id" uuid NOT NULL,
    "position" integer NOT NULL,
    "kind" text NOT NULL,
    "config" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "continue_on_failure" boolean DEFAULT false NOT NULL,
    "retries" integer DEFAULT 0 NOT NULL,
    "timeout_seconds" integer,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runbook_actions_runbook_id_runbooks_id_fk"
        FOREIGN KEY ("runbook_id") REFERENCES "runbooks"("id")
        ON DELETE CASCADE,
    CONSTRAINT "runbook_actions_kind_check"
        CHECK ("kind" IN ('restart', 'redeploy', 'scale', 'rollback', 'run_command', 'webhook')),
    CONSTRAINT "runbook_actions_retries_check"
        CHECK ("retries" >= 0 AND "retries" <= 20),
    CONSTRAINT "runbook_actions_timeout_seconds_check"
        CHECK ("timeout_seconds" IS NULL OR ("timeout_seconds" >= 1 AND "timeout_seconds" <= 86400)),
    CONSTRAINT "runbook_actions_position_check"
        CHECK ("position" >= 0)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "runbook_actions_runbook_position_uq"
    ON "runbook_actions" ("runbook_id", "position");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "runbook_runs" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "runbook_id" uuid NOT NULL,
    "organization_id" text NOT NULL,
    "status" text DEFAULT 'queued' NOT NULL,
    "trigger" text NOT NULL,
    "dry_run" boolean DEFAULT false NOT NULL,
    "actor" jsonb,
    "approval_id" uuid,
    "started_at" timestamp with time zone,
    "finished_at" timestamp with time zone,
    "error" text,
    "summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runbook_runs_runbook_id_runbooks_id_fk"
        FOREIGN KEY ("runbook_id") REFERENCES "runbooks"("id")
        ON DELETE CASCADE,
    CONSTRAINT "runbook_runs_status_check"
        CHECK ("status" IN ('pending_approval', 'queued', 'running', 'succeeded', 'partial', 'failed', 'cancelled', 'dry_run')),
    CONSTRAINT "runbook_runs_trigger_check"
        CHECK ("trigger" IN ('manual', 'alert', 'incident', 'schedule'))
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "runbook_runs_runbook_created_idx"
    ON "runbook_runs" ("runbook_id", "created_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "runbook_runs_status_created_idx"
    ON "runbook_runs" ("status", "created_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "runbook_runs_organization_idx"
    ON "runbook_runs" ("organization_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "runbook_action_runs" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "run_id" uuid NOT NULL,
    "action_id" uuid,
    "position" integer NOT NULL,
    "kind" text NOT NULL,
    "status" text DEFAULT 'pending' NOT NULL,
    "attempts" integer DEFAULT 0 NOT NULL,
    "outcome" jsonb,
    "error" text,
    "started_at" timestamp with time zone,
    "finished_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runbook_action_runs_run_id_runbook_runs_id_fk"
        FOREIGN KEY ("run_id") REFERENCES "runbook_runs"("id")
        ON DELETE CASCADE,
    CONSTRAINT "runbook_action_runs_status_check"
        CHECK ("status" IN ('pending', 'running', 'succeeded', 'failed', 'skipped', 'dry_run', 'unsupported')),
    CONSTRAINT "runbook_action_runs_attempts_check"
        CHECK ("attempts" >= 0)
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "runbook_action_runs_run_position_idx"
    ON "runbook_action_runs" ("run_id", "position");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "runbook_action_runs_status_idx"
    ON "runbook_action_runs" ("status");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "runbook_approvals" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "runbook_id" uuid NOT NULL,
    "run_id" uuid NOT NULL,
    "requested_by" text,
    "approver_user_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "status" text DEFAULT 'pending' NOT NULL,
    "decided_by" text,
    "decided_at" timestamp with time zone,
    "comment" text,
    "expires_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runbook_approvals_runbook_id_runbooks_id_fk"
        FOREIGN KEY ("runbook_id") REFERENCES "runbooks"("id")
        ON DELETE CASCADE,
    CONSTRAINT "runbook_approvals_run_id_runbook_runs_id_fk"
        FOREIGN KEY ("run_id") REFERENCES "runbook_runs"("id")
        ON DELETE CASCADE,
    CONSTRAINT "runbook_approvals_status_check"
        CHECK ("status" IN ('pending', 'approved', 'rejected', 'expired'))
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "runbook_approvals_run_uq"
    ON "runbook_approvals" ("run_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "runbook_approvals_runbook_created_idx"
    ON "runbook_approvals" ("runbook_id", "created_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "runbook_approvals_status_expires_idx"
    ON "runbook_approvals" ("status", "expires_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "runbook_events" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "run_id" uuid,
    "runbook_id" uuid NOT NULL,
    "kind" text NOT NULL,
    "actor" text,
    "detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runbook_events_run_id_runbook_runs_id_fk"
        FOREIGN KEY ("run_id") REFERENCES "runbook_runs"("id")
        ON DELETE CASCADE,
    CONSTRAINT "runbook_events_runbook_id_runbooks_id_fk"
        FOREIGN KEY ("runbook_id") REFERENCES "runbooks"("id")
        ON DELETE CASCADE
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "runbook_events_runbook_id_idx"
    ON "runbook_events" ("runbook_id", "id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "runbook_events_run_id_idx"
    ON "runbook_events" ("run_id", "id");
