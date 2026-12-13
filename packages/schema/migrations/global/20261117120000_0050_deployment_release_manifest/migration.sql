-- DEPLOY-003: the release manifest a deployment was queued with.
-- Additive and nullable: rows created before this column simply have no manifest.
ALTER TABLE "deployments" ADD COLUMN IF NOT EXISTS "release_manifest" jsonb;
