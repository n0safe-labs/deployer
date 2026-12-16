-- 0301_group_tree_version.sql
-- G07-3: optimistic concurrency version for the group tree.
--
-- Every group row starts at version 1. Whole-tree saves send the version they
-- read; a stale save is refused inside the transaction instead of overwriting
-- newer rows. Every group tree mutation bumps the root version.
--
-- IDEMPOTENCY: the column and constraint are added conditionally so a restored
-- volume that still has the DDL but lost the migration journal can re-run this.

ALTER TABLE "groups"
    ADD COLUMN IF NOT EXISTS "version" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'groups_version_check'
          AND conrelid = 'public."groups"'::regclass
    ) THEN
        ALTER TABLE "groups"
            ADD CONSTRAINT "groups_version_check" CHECK ("version" >= 1);
    END IF;
END
$$;
