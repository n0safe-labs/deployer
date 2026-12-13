-- 0193_watch_subscriptions.sql
-- D05: watch subscriptions with in-app delivery (migration 0193).
--
-- ── WHY A WATCHED SERVICE CARRIES ITS PROJECT ───────────────────────────────
-- A service belongs to exactly one project, so the row stores both. The
-- project is the permission boundary and the fan-out key: when an activity
-- event lands, delivery joins on (project_id, resource_kind, resource_id)
-- without resolving the service row at write time. For a watched project,
-- `project_id` and `resource_id` are the same id.
--
-- ── WHY THE UNIQUE TRIPLE IS `(user_id, resource_kind, resource_id)` ────────
-- Watching the same thing twice is one subscription, not two deliveries.
-- The unique index makes `watch` idempotent at the DB level (a retried watch
-- returns the existing row), and `unwatch` names the same triple.
--
-- ── WHY `resource_id` IS TEXT ───────────────────────────────────────────────
-- One table serves both kinds (`resource_kind` says which, checked below).
-- Visibility is permission-checked at watch time by the writer
-- (`watch_not_visible`); the row is a subscription, not an access grant.
--
-- ── TIMESTAMPS ──────────────────────────────────────────────────────────────
-- Plain `timestamp` (no time zone), matching the drizzle schema and the
-- neighbouring project tables (`projects`, `variable_groups`).
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Every object is created conditionally (0156 style), so a restored volume
-- that kept the DDL but lost the journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "watch_subscriptions" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "user_id" text NOT NULL,
    "project_id" uuid NOT NULL,
    "resource_kind" text NOT NULL,
    "resource_id" text NOT NULL,
    "created_at" timestamp DEFAULT now() NOT NULL,
    CONSTRAINT "watch_subscriptions_organization_id_organization_id_fk"
        FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
        ON DELETE RESTRICT,
    CONSTRAINT "watch_subscriptions_user_id_user_id_fk"
        FOREIGN KEY ("user_id") REFERENCES "user"("id")
        ON DELETE CASCADE,
    CONSTRAINT "watch_subscriptions_project_id_projects_id_fk"
        FOREIGN KEY ("project_id") REFERENCES "projects"("id")
        ON DELETE CASCADE,
    CONSTRAINT "watch_subscriptions_resource_kind_check"
        CHECK ("resource_kind" IN ('project', 'service'))
);
--> statement-breakpoint

-- One subscription per (person, thing); `watch` upserts on this.
CREATE UNIQUE INDEX IF NOT EXISTS "watch_subscriptions_user_resource_uidx"
    ON "watch_subscriptions" ("user_id", "resource_kind", "resource_id");
--> statement-breakpoint

-- "What am I watching", newest first.
CREATE INDEX IF NOT EXISTS "watch_subscriptions_user_created_idx"
    ON "watch_subscriptions" ("user_id", "created_at");
--> statement-breakpoint

-- The delivery fan-out on an activity write: who watches this thing?
CREATE INDEX IF NOT EXISTS "watch_subscriptions_project_resource_idx"
    ON "watch_subscriptions" ("project_id", "resource_kind", "resource_id");
