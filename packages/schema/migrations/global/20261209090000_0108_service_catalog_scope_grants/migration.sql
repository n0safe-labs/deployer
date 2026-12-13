-- 0108_service_catalog_scope_grants.sql
-- B8: project-collaborator → group-grant migration.
--
-- ── WHAT THIS DOES ─────────────────────────────────────────────────────────
-- `project_collaborators` is the legacy membership model. `group_grants` is the
-- model every tree access decision reads. Every collaborator becomes a `user`
-- grant on the project's top-level group(s), with the role ladder mapped:
--
--   project maintainer → group maintainer
--   project deployer   → group developer       (the same rank under both names)
--   project viewer     → group viewer
--
-- A collaborator's `owner` role never occurs (ownership is the project row, not a
-- membership), so it is skipped rather than invented.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- `group_grants(group_id, subject_type, subject_id)` is unique. The backfill uses
-- `ON CONFLICT DO NOTHING`, so running it twice creates no second row and never
-- overrides a grant an operator wrote after the first run.
--
-- ── WHY A TRIGGER, NOT ONLY A ONE-OFF COPY ─────────────────────────────────
-- The legacy write paths (invite/update/remove collaborator) stay live until the
-- migration is verified. The trigger mirrors those three writes into grants, and
-- the group access service mirrors grant writes back to `project_collaborators`,
-- so both models stay consistent while readers move over. There is no trigger on
-- `group_grants`, so the two mirrors cannot recurse.
--
-- ── ROLLBACK (run only after verification) ─────────────────────────────────
--   DROP TRIGGER IF EXISTS project_collaborators_group_grant_mirror
--       ON project_collaborators;
--   DROP FUNCTION IF EXISTS mirror_project_collaborator_to_group_grant();
--   DELETE FROM group_grants WHERE created_by = 'migration:0108';
-- Grants written afterwards by the trigger carry the inviter's id (or
-- 'project_collaborators'), so this rollback removes only rows the COPY created.

-- The group tree now resolves a caller's projects by subject (grants), so this
-- lookup is on the hot path of every tree read. The existing indexes start at
-- group_id and cannot serve it.
CREATE INDEX IF NOT EXISTS "group_grants_subject_lookup_idx"
    ON "group_grants" ("subject_type", "subject_id");
--> statement-breakpoint

INSERT INTO "group_grants" (
    "id", "group_id", "subject_type", "subject_id", "role", "created_by",
    "created_at", "updated_at"
)
SELECT
    gen_random_uuid(),
    g."id",
    'user',
    pc."user_id",
    CASE pc."role"::text
        WHEN 'maintainer' THEN 'maintainer'
        WHEN 'deployer' THEN 'developer'
        WHEN 'viewer' THEN 'viewer'
    END,
    'migration:0108',
    now(),
    now()
FROM "project_collaborators" pc
INNER JOIN "groups" g ON g."project_id" = pc."project_id"
WHERE pc."role"::text IN ('maintainer', 'deployer', 'viewer')
ON CONFLICT ("group_id", "subject_type", "subject_id") DO NOTHING;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION mirror_project_collaborator_to_group_grant()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        DELETE FROM "group_grants" gg
        USING "groups" g
        WHERE gg."group_id" = g."id"
          AND g."project_id" = OLD."project_id"
          AND gg."subject_type" = 'user'
          AND gg."subject_id" = OLD."user_id";
        RETURN OLD;
    END IF;

    -- Ownership is the project row, never a collaborator role.
    IF NEW."role"::text NOT IN ('maintainer', 'deployer', 'viewer') THEN
        RETURN NEW;
    END IF;

    INSERT INTO "group_grants" (
        "id", "group_id", "subject_type", "subject_id", "role", "created_by",
        "created_at", "updated_at"
    )
    SELECT
        gen_random_uuid(),
        g."id",
        'user',
        NEW."user_id",
        CASE NEW."role"::text
            WHEN 'maintainer' THEN 'maintainer'
            WHEN 'deployer' THEN 'developer'
            WHEN 'viewer' THEN 'viewer'
        END,
        COALESCE(NEW."invited_by", 'project_collaborators'),
        now(),
        now()
    FROM "groups" g
    WHERE g."project_id" = NEW."project_id"
    ON CONFLICT ("group_id", "subject_type", "subject_id")
    DO UPDATE SET
        "role" = EXCLUDED."role",
        "updated_at" = now();

    RETURN NEW;
END;
$$;
--> statement-breakpoint

DROP TRIGGER IF EXISTS project_collaborators_group_grant_mirror
    ON "project_collaborators";
--> statement-breakpoint

CREATE TRIGGER project_collaborators_group_grant_mirror
AFTER INSERT OR UPDATE OR DELETE ON "project_collaborators"
FOR EACH ROW EXECUTE FUNCTION mirror_project_collaborator_to_group_grant();
