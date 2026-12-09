-- 0135_database_branches.sql
-- B06: managed-database branches. A branch is a REAL logical database on its
-- source managed Postgres instance (a physical dump/restore), never a template
-- or copy-on-write shortcut.
--
-- `source_database_id` is a SEMANTIC reference to managed_databases.id: there is
-- deliberately no cross-table FK, because branch history must survive a source
-- row that is being removed and teardown reports the missing source instead of
-- cascading its evidence away.
--
-- No credential is stored. `database_name` is the runtime-derived, strict
-- identifier this row owns; delete re-derives it before emitting a DROP.
CREATE TABLE IF NOT EXISTS "database_branches" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "project_id" uuid NOT NULL,
    "source_database_id" uuid NOT NULL,
    "name" text NOT NULL,
    "database_name" text NOT NULL,
    "mode" text NOT NULL,
    "status" text DEFAULT 'creating' NOT NULL,
    "source_backup_execution_id" uuid,
    "pitr_target_at" timestamp with time zone,
    "expires_at" timestamp with time zone,
    "size_bytes" bigint,
    "last_error" text,
    "created_by" text,
    "metadata" jsonb,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    "deleted_at" timestamp with time zone,
    CONSTRAINT "database_branches_mode_check"
        CHECK ("mode" IN ('live', 'backup', 'pitr')),
    CONSTRAINT "database_branches_status_check" CHECK (
        "status" IN (
            'creating', 'restoring', 'ready', 'failed',
            'expiring', 'expired', 'deleting', 'deleted'
        )
    )
);

-- A name is unique per source until its row is deleted; the history row stays
-- visible and the name may be reused afterwards.
CREATE UNIQUE INDEX IF NOT EXISTS "database_branches_source_name_uidx"
    ON "database_branches" ("source_database_id", "name")
    WHERE "deleted_at" IS NULL;

-- The expiry sweeper: ready/expiring rows whose TTL has elapsed, in one scan.
CREATE INDEX IF NOT EXISTS "database_branches_status_expires_idx"
    ON "database_branches" ("status", "expires_at");

-- The screen reads one project's branches, usually for one source.
CREATE INDEX IF NOT EXISTS "database_branches_project_source_idx"
    ON "database_branches" ("project_id", "source_database_id");
