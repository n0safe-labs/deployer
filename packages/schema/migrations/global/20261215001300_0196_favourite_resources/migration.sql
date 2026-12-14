-- 0196_favourite_resources.sql
-- D06: favourite resources — the caller's pinned resources, keyed on the
-- resource id so a rename upstream never unpins one.
--
-- ── WHY THIS IS ITS OWN TABLE, NOT A FLAG ON RECENTS ────────────────────────
-- A recent is a bounded, self-pruning history (migration 0195); a favourite
-- is a deliberate pin that must survive the prune. One table with a flag
-- would force every prune to honour pins and every list to filter them out.
-- The (user_id, kind, resource_id) identity and the name/path snapshots are
-- the same shape as recents, on purpose.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- Every object is created conditionally, so a restored volume that still
-- has the DDL but lost the migration journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "favourite_resources" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "user_id" text NOT NULL,
    "kind" text NOT NULL,
    "resource_id" text NOT NULL,
    "name" text NOT NULL,
    "path" text NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "favourite_resources_user_id_fk"
        FOREIGN KEY ("user_id") REFERENCES "user"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "favourite_resources_kind_check"
        CHECK (char_length("kind") > 0 AND char_length("kind") <= 64),
    CONSTRAINT "favourite_resources_resource_id_check"
        CHECK (char_length("resource_id") > 0 AND char_length("resource_id") <= 200),
    CONSTRAINT "favourite_resources_name_check"
        CHECK (char_length("name") > 0 AND char_length("name") <= 200),
    CONSTRAINT "favourite_resources_path_check"
        CHECK (char_length("path") > 0 AND char_length("path") <= 500)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "favourite_resources_user_kind_resource_uidx"
    ON "favourite_resources" ("user_id", "kind", "resource_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "favourite_resources_user_created_idx"
    ON "favourite_resources" ("user_id", "created_at" DESC);
