-- 0192_project_activity.sql
-- D05: the per-project activity feed (migration 0192).
--
-- ── WHY A STORED, APPEND-ONLY FEED ──────────────────────────────────────────
-- The facts a project screen narrates live in several owners' (often pruned)
-- tables. One row per fact, written by the owning action through
-- `activity.record`, keeps the feed one bounded query and true after its
-- source row is gone.
--
-- ── WHY `kind` IS OPEN TEXT ─────────────────────────────────────────────────
-- New waves add kinds (`deployment_started`, `comment_posted`, …). A Postgres
-- enum or a CHECK would make each addition a migration that must land before
-- its writer. The contract's bounded string schema is the validator; an
-- unlisted kind still renders from its stored label and href.
--
-- ── WHY `resource_kind` AND `actor_kind` CARRY CHECKS ───────────────────────
-- Those two vocabularies are closed: a typo in a resource kind is a broken
-- link, and the actor discriminant is what separates "the system did it"
-- from "the account was deleted" (`actor_id` is SET NULL). A user act always
-- names the user (`project_activity_events_actor_check`).
--
-- ── WHY `href`/`resource_label` ARE STORED ──────────────────────────────────
-- The link is written when the event happens. A pruned deployment has no row
-- left to derive a target from a month later; the stored href is the stable
-- dashboard link the feed entry still opens.
--
-- ── TIMESTAMPS ──────────────────────────────────────────────────────────────
-- Plain `timestamp` (no time zone), matching the drizzle schema and the
-- neighbouring project tables (`projects`, `variable_groups`).
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Every object is created conditionally (0156 style), so a restored volume
-- that kept the DDL but lost the journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "project_activity_events" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid NOT NULL,
    "actor_id" text,
    "actor_kind" text NOT NULL,
    "kind" text NOT NULL,
    "resource_kind" text NOT NULL,
    "resource_id" text NOT NULL,
    "resource_label" text,
    "href" text NOT NULL,
    "detail" text,
    "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "created_at" timestamp DEFAULT now() NOT NULL,
    CONSTRAINT "project_activity_events_organization_id_organization_id_fk"
        FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
        ON DELETE RESTRICT,
    CONSTRAINT "project_activity_events_project_id_projects_id_fk"
        FOREIGN KEY ("project_id") REFERENCES "projects"("id")
        ON DELETE CASCADE,
    CONSTRAINT "project_activity_events_actor_id_user_id_fk"
        FOREIGN KEY ("actor_id") REFERENCES "user"("id")
        ON DELETE SET NULL,
    CONSTRAINT "project_activity_events_actor_kind_check"
        CHECK ("actor_kind" IN ('user', 'system')),
    CONSTRAINT "project_activity_events_resource_kind_check"
        CHECK ("resource_kind" IN ('project', 'service', 'release', 'incident', 'deployment', 'environment')),
    CONSTRAINT "project_activity_events_actor_check"
        CHECK ("actor_kind" = 'system' OR "actor_id" IS NOT NULL)
);
--> statement-breakpoint

-- The feed read: one project's newest facts first.
CREATE INDEX IF NOT EXISTS "project_activity_events_project_created_idx"
    ON "project_activity_events" ("project_id", "created_at" DESC);
--> statement-breakpoint

-- The kind-filtered feed read for one project.
CREATE INDEX IF NOT EXISTS "project_activity_events_project_kind_created_idx"
    ON "project_activity_events" ("project_id", "kind", "created_at" DESC);
--> statement-breakpoint

-- "Everything this person did" across their projects.
CREATE INDEX IF NOT EXISTS "project_activity_events_actor_created_idx"
    ON "project_activity_events" ("actor_id", "created_at" DESC);
