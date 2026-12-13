-- 0191_resource_comments.sql
-- D05: resource comments with mentions and edit history (migration 0191).
--
-- ── WHY ONE TABLE FOR FOUR RESOURCE KINDS ───────────────────────────────────
-- A comment is the same fact whatever it hangs off. `resource_kind` carries
-- the closed vocabulary (project/service/release/incident); `resource_id` is
-- the subject id as text (a uuid for the first three, an incident id for an
-- incident), validated for existence and visibility by the writer, never a
-- hard FK: a discussion must outlive the pruned deployment or resolved
-- incident it was about.
--
-- ── WHY `project_id` IS NULLABLE, WITH A CHECK ──────────────────────────────
-- An incident can exist with no project, and its discussion must not need a
-- fake project row. `resource_comments_project_required_check` is the whole
-- rule: an incident may carry a NULL project, everything else must name one.
-- Permission-checked reads key off `project_id` when present.
--
-- ── WHY MENTIONS ARE ROWS ───────────────────────────────────────────────────
-- Writers resolve `@userId` tokens (and explicit mention ids) against project
-- membership ONCE, at write time, and store one row per mentioned user.
-- Readers never re-parse the body, so a mention cannot appear or vanish when
-- somebody renames or leaves, and an unknown mention is a typed refusal at
-- write time instead of a silent no-op.
--
-- ── WHY REVISIONS STORE THE PRIOR BODY ──────────────────────────────────────
-- Every edit appends the previous body (and its editor) here, in the same
-- transaction as the edit, before the comment row takes the new body. The
-- current body plus these rows reconstruct the full history.
--
-- ── TIMESTAMPS ──────────────────────────────────────────────────────────────
-- Plain `timestamp` (no time zone), matching the drizzle schema and the
-- neighbouring project tables (`projects`, `variable_groups`).
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Every object is created conditionally (0156 style), so a restored volume
-- that kept the DDL but lost the journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "resource_comments" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "resource_kind" text NOT NULL,
    "resource_id" text NOT NULL,
    "author_id" text,
    "body" text NOT NULL,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL,
    "edited_at" timestamp,
    "deleted_at" timestamp,
    CONSTRAINT "resource_comments_organization_id_organization_id_fk"
        FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
        ON DELETE RESTRICT,
    CONSTRAINT "resource_comments_project_id_projects_id_fk"
        FOREIGN KEY ("project_id") REFERENCES "projects"("id")
        ON DELETE CASCADE,
    CONSTRAINT "resource_comments_author_id_user_id_fk"
        FOREIGN KEY ("author_id") REFERENCES "user"("id")
        ON DELETE SET NULL,
    CONSTRAINT "resource_comments_resource_kind_check"
        CHECK ("resource_kind" IN ('project', 'service', 'release', 'incident')),
    CONSTRAINT "resource_comments_project_required_check"
        CHECK ("resource_kind" = 'incident' OR "project_id" IS NOT NULL),
    CONSTRAINT "resource_comments_body_check"
        CHECK (length("body") <= 4000 AND length(trim("body")) > 0)
);
--> statement-breakpoint

-- The project-scoped thread read: one resource's comments, oldest first.
CREATE INDEX IF NOT EXISTS "resource_comments_project_resource_idx"
    ON "resource_comments" ("project_id", "resource_kind", "resource_id", "created_at");
--> statement-breakpoint

-- The incident path has no project to key on.
CREATE INDEX IF NOT EXISTS "resource_comments_resource_idx"
    ON "resource_comments" ("resource_kind", "resource_id", "created_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "resource_comment_mentions" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "comment_id" uuid NOT NULL,
    "user_id" text NOT NULL,
    "organization_id" text NOT NULL,
    "created_at" timestamp DEFAULT now() NOT NULL,
    CONSTRAINT "resource_comment_mentions_comment_id_resource_comments_id_fk"
        FOREIGN KEY ("comment_id") REFERENCES "resource_comments"("id")
        ON DELETE CASCADE,
    CONSTRAINT "resource_comment_mentions_user_id_user_id_fk"
        FOREIGN KEY ("user_id") REFERENCES "user"("id")
        ON DELETE CASCADE,
    CONSTRAINT "resource_comment_mentions_organization_id_organization_id_fk"
        FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
        ON DELETE RESTRICT
);
--> statement-breakpoint

-- One mention per person per comment; a retried write cannot double-notify.
CREATE UNIQUE INDEX IF NOT EXISTS "resource_comment_mentions_comment_user_uidx"
    ON "resource_comment_mentions" ("comment_id", "user_id");
--> statement-breakpoint

-- "Comments mentioning me" reads one person's rows.
CREATE INDEX IF NOT EXISTS "resource_comment_mentions_user_idx"
    ON "resource_comment_mentions" ("user_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "resource_comment_revisions" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "comment_id" uuid NOT NULL,
    "body" text NOT NULL,
    "edited_by" text,
    "created_at" timestamp DEFAULT now() NOT NULL,
    CONSTRAINT "resource_comment_revisions_comment_id_resource_comments_id_fk"
        FOREIGN KEY ("comment_id") REFERENCES "resource_comments"("id")
        ON DELETE CASCADE,
    CONSTRAINT "resource_comment_revisions_edited_by_user_id_fk"
        FOREIGN KEY ("edited_by") REFERENCES "user"("id")
        ON DELETE SET NULL
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "resource_comment_revisions_comment_created_idx"
    ON "resource_comment_revisions" ("comment_id", "created_at");
