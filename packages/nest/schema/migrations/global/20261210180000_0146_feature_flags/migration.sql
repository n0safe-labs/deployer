-- 0146_feature_flags.sql
-- B10: persisted feature flags with typed value kinds, four scopes, a
-- deterministic rollout and an append-only audit trail.
--
-- ── WHY TWO TABLES ─────────────────────────────────────────────────────────
-- `feature_flags` is the current decision (key, kind/value, enabled, scope,
-- rollout, row_version). `feature_flag_events` is how it got there: one
-- append-only row per write with before/after snapshots. The evaluator reads
-- only the first table; the audit panel reads the second.
--
-- ── WHY `flag_id` HAS NO FOREIGN KEY ───────────────────────────────────────
-- A delete must leave a `deleted` event behind. `ON DELETE CASCADE` would erase
-- that row (and every earlier event) in the same transaction, and `SET NULL`
-- would lose the key the audit panel looks the flag up by. The id is therefore
-- a historical identifier, indexed with `created_at`.
--
-- ── WHY THE SCOPE IS FOUR TYPED IDS ────────────────────────────────────────
-- `platform | project | environment | service` is closed, and each scope names
-- exactly one target. The CHECK makes a project row with an environment id (or
-- a `scope_ref` that disagrees with the target) impossible.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Every object is created conditionally, so a restored volume that still has the
-- DDL but lost the migration journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "feature_flags" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "key" text NOT NULL,
    "name" text NOT NULL,
    "description" text DEFAULT '' NOT NULL,
    "kind" text NOT NULL,
    "value" jsonb NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "scope_kind" text NOT NULL,
    "scope_ref" text NOT NULL,
    "project_id" uuid,
    "environment_id" uuid,
    "service_id" uuid,
    "priority" integer DEFAULT 0 NOT NULL,
    "rollout_percentage" integer DEFAULT 100 NOT NULL,
    "row_version" integer DEFAULT 1 NOT NULL,
    "created_by" text,
    "updated_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "feature_flags_project_id_projects_id_fk"
        FOREIGN KEY ("project_id") REFERENCES "projects"("id")
        ON DELETE CASCADE,
    CONSTRAINT "feature_flags_environment_id_environments_id_fk"
        FOREIGN KEY ("environment_id") REFERENCES "environments"("id")
        ON DELETE CASCADE,
    CONSTRAINT "feature_flags_service_id_services_id_fk"
        FOREIGN KEY ("service_id") REFERENCES "services"("id")
        ON DELETE CASCADE,
    CONSTRAINT "feature_flags_key_check"
        CHECK ("key" ~ '^[a-z0-9][a-z0-9._-]{0,119}$'),
    CONSTRAINT "feature_flags_kind_check"
        CHECK ("kind" IN ('boolean', 'string', 'number', 'json')),
    CONSTRAINT "feature_flags_rollout_check"
        CHECK ("rollout_percentage" BETWEEN 0 AND 100),
    CONSTRAINT "feature_flags_row_version_check"
        CHECK ("row_version" >= 1),
    CONSTRAINT "feature_flags_scope_check"
        CHECK (
            ("scope_kind" = 'platform'
                AND "project_id" IS NULL
                AND "environment_id" IS NULL
                AND "service_id" IS NULL
                AND "scope_ref" = 'platform')
            OR ("scope_kind" = 'project'
                AND "project_id" IS NOT NULL
                AND "environment_id" IS NULL
                AND "service_id" IS NULL
                AND "scope_ref" = "project_id"::text)
            OR ("scope_kind" = 'environment'
                AND "project_id" IS NULL
                AND "environment_id" IS NOT NULL
                AND "service_id" IS NULL
                AND "scope_ref" = "environment_id"::text)
            OR ("scope_kind" = 'service'
                AND "project_id" IS NULL
                AND "environment_id" IS NULL
                AND "service_id" IS NOT NULL
                AND "scope_ref" = "service_id"::text)
        ),
    CONSTRAINT "feature_flags_value_kind_check"
        CHECK (
            ("kind" = 'boolean' AND jsonb_typeof("value") = 'boolean')
            OR ("kind" = 'string' AND jsonb_typeof("value") = 'string')
            OR ("kind" = 'number' AND jsonb_typeof("value") = 'number')
            OR ("kind" = 'json' AND jsonb_typeof("value") IN ('object', 'array'))
        )
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "feature_flags_org_key_scope_uidx"
    ON "feature_flags" ("organization_id", "key", "scope_kind", "scope_ref");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "feature_flags_org_key_idx"
    ON "feature_flags" ("organization_id", "key");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "feature_flags_org_project_idx"
    ON "feature_flags" ("organization_id", "project_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "feature_flag_events" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "flag_id" uuid NOT NULL,
    "organization_id" text NOT NULL,
    "action" text NOT NULL,
    "actor_id" text,
    "before" jsonb,
    "after" jsonb,
    "note" text DEFAULT '' NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "feature_flag_events_action_check"
        CHECK ("action" IN (
            'created', 'updated', 'deleted', 'enabled', 'disabled',
            'value_changed', 'rollout_changed', 'scope_changed'
        ))
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "feature_flag_events_flag_created_idx"
    ON "feature_flag_events" ("flag_id", "created_at" DESC);
