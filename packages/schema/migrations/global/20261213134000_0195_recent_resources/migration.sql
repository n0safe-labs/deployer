-- 0195_recent_resources.sql
-- D06: recent resources — the caller's bounded history of opened resources,
-- newest first, pruned to 50 per user by the BFF write.
--
-- ── WHY (USER, KIND, RESOURCE_ID) IS THE IDENTITY ───────────────────────────
-- Opening the same resource again refreshes one row (name/path snapshot,
-- last_opened_at, open_count) instead of appending a duplicate the list
-- would have to collapse. The unique index is the upsert target.
--
-- ── WHY NAME AND PATH ARE SNAPSHOTS ─────────────────────────────────────────
-- The row is a shortcut, not a join: it renders what was opened, and a stale
-- snapshot after an upstream rename is cosmetic because the path resolves by
-- the stored console path, refreshed on the next open.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- Every object is created conditionally, so a restored volume that still
-- has the DDL but lost the migration journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "recent_resources" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "user_id" text NOT NULL,
    "kind" text NOT NULL,
    "resource_id" text NOT NULL,
    "name" text NOT NULL,
    "path" text NOT NULL,
    "last_opened_at" timestamp with time zone DEFAULT now() NOT NULL,
    "open_count" integer DEFAULT 1 NOT NULL,
    CONSTRAINT "recent_resources_user_id_fk"
        FOREIGN KEY ("user_id") REFERENCES "user"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "recent_resources_open_count_check"
        CHECK ("open_count" >= 1),
    CONSTRAINT "recent_resources_kind_check"
        CHECK (char_length("kind") > 0 AND char_length("kind") <= 64),
    CONSTRAINT "recent_resources_resource_id_check"
        CHECK (char_length("resource_id") > 0 AND char_length("resource_id") <= 200),
    CONSTRAINT "recent_resources_name_check"
        CHECK (char_length("name") > 0 AND char_length("name") <= 200),
    CONSTRAINT "recent_resources_path_check"
        CHECK (char_length("path") > 0 AND char_length("path") <= 500)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "recent_resources_user_kind_resource_uidx"
    ON "recent_resources" ("user_id", "kind", "resource_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "recent_resources_user_last_opened_idx"
    ON "recent_resources" ("user_id", "last_opened_at" DESC);
