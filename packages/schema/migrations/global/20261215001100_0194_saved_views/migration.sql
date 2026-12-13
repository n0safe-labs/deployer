-- 0194_saved_views.sql
-- D06: saved views — a named filter map for one console list screen, scoped
-- to a user or to a project.
--
-- ── WHY TWO PARTIAL UNIQUE INDEXES ──────────────────────────────────────────
-- A user view is unique per (owner, screen, name); a project view is unique
-- per (project, screen, name). One index cannot express both because the
-- owner of a project view is its creator, not its scope. Two partial indexes
-- keyed on the scope column give each shape its own uniqueness, and the
-- BFF's idempotent POST upserts against the matching one.
--
-- ── WHY THE SCOPE/PROJECT COHERENCE IS A CHECK ──────────────────────────────
-- A project view without a project, or a user view carrying one, would be
-- listed for nobody. The CHECK makes the incoherent row unrepresentable:
-- project scope requires project_id, user scope forbids it.
--
-- ── WHY `screen` HAS NO CHECK LIST ──────────────────────────────────────────
-- A stored view whose screen left the registry must stay readable so the API
-- can report it stale instead of the row vanishing. The screen vocabulary
-- lives in the BFF contract; this table only bounds its length.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- Every object is created conditionally, so a restored volume that still
-- has the DDL but lost the migration journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "saved_views" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "owner_id" text NOT NULL,
    "project_id" uuid,
    "scope" text NOT NULL,
    "screen" text NOT NULL,
    "name" text NOT NULL,
    "filters" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "saved_views_owner_id_fk"
        FOREIGN KEY ("owner_id") REFERENCES "user"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "saved_views_project_id_fk"
        FOREIGN KEY ("project_id") REFERENCES "projects"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "saved_views_scope_check"
        CHECK ("scope" IN ('user', 'project')),
    CONSTRAINT "saved_views_scope_project_check"
        CHECK (("scope" = 'project' AND "project_id" IS NOT NULL) OR ("scope" = 'user' AND "project_id" IS NULL)),
    CONSTRAINT "saved_views_name_check"
        CHECK (char_length(btrim("name")) > 0 AND char_length("name") <= 120),
    CONSTRAINT "saved_views_screen_check"
        CHECK (char_length("screen") > 0 AND char_length("screen") <= 64)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "saved_views_owner_screen_name_uidx"
    ON "saved_views" ("owner_id", "screen", "name") WHERE "scope" = 'user';
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "saved_views_project_screen_name_uidx"
    ON "saved_views" ("project_id", "screen", "name") WHERE "scope" = 'project';
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "saved_views_owner_screen_idx"
    ON "saved_views" ("owner_id", "screen");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "saved_views_project_screen_idx"
    ON "saved_views" ("project_id", "screen");
