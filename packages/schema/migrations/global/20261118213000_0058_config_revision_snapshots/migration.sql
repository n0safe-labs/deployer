-- PROJ-029: dashboard config revisions.
--
-- The ledger was git-only (FEAT-160): one row per applied commit. A dashboard
-- settings/env edit has no commit, so the git columns become nullable and a
-- dashboard row carries the resource it snapshots instead. Additive for the
-- existing rows (source defaults to 'git'); no backfill can invent a snapshot
-- for state that was never captured.
CREATE TYPE "config_revision_source" AS ENUM ('git', 'dashboard');
--> statement-breakpoint

CREATE TYPE "config_revision_resource_type" AS ENUM ('project', 'service', 'environment');
--> statement-breakpoint

ALTER TABLE "config_revisions" ALTER COLUMN "commit_sha" DROP NOT NULL;
--> statement-breakpoint

ALTER TABLE "config_revisions" ALTER COLUMN "author_name" DROP NOT NULL;
--> statement-breakpoint

ALTER TABLE "config_revisions" ALTER COLUMN "author_email" DROP NOT NULL;
--> statement-breakpoint

ALTER TABLE "config_revisions" ALTER COLUMN "signature" DROP NOT NULL;
--> statement-breakpoint

ALTER TABLE "config_revisions" ALTER COLUMN "expected_plan_hash" DROP NOT NULL;
--> statement-breakpoint

ALTER TABLE "config_revisions" ALTER COLUMN "actual_plan_hash" DROP NOT NULL;
--> statement-breakpoint

ALTER TABLE "config_revisions" ALTER COLUMN "plan" DROP NOT NULL;
--> statement-breakpoint

ALTER TABLE "config_revisions" ADD COLUMN IF NOT EXISTS "source" "config_revision_source" DEFAULT 'git' NOT NULL;
--> statement-breakpoint

ALTER TABLE "config_revisions" ADD COLUMN IF NOT EXISTS "resource_type" "config_revision_resource_type";
--> statement-breakpoint

ALTER TABLE "config_revisions" ADD COLUMN IF NOT EXISTS "resource_id" uuid;
--> statement-breakpoint

ALTER TABLE "config_revisions" ADD COLUMN IF NOT EXISTS "snapshot" jsonb;
--> statement-breakpoint

ALTER TABLE "config_revisions" ADD COLUMN IF NOT EXISTS "snapshot_hash" text;
--> statement-breakpoint

ALTER TABLE "config_revisions" ADD COLUMN IF NOT EXISTS "parent_revision_id" uuid;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "config_revisions_resource_idx" ON "config_revisions" USING btree ("resource_type", "resource_id", "applied_at");
