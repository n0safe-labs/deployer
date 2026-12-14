-- 0214_project_archived_index.sql
-- E02: index the archive stamp on `projects` (migration 0214).
--
-- ── WHY THERE IS NO `archived_at` COLUMN ────────────────────────────────────
-- By existing design (see `projects.metadata` in
-- packages/schema/src/global/project/deployment.ts) a project is archived
-- by stamping `metadata->>'archivedAt'` — absent means live. The archive
-- state is therefore a metadata JSONB fact, not a column; this migration
-- only adds the expression index that makes the archived-by-default list
-- filter (`archived = false` unless explicitly opted in) cheap, without
-- changing where the fact lives.

CREATE INDEX IF NOT EXISTS "projects_archived_at_idx" ON "projects" ((metadata->>'archivedAt'));
