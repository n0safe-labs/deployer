-- 0111_release_policy.sql
-- C01: the release policy moves from the dashboard's browser state to the
-- server. One document per service; the version column is the editor's
-- optimistic-concurrency token. The policy's pre/post hook scripts are mirrored
-- into services.builder_config by the writer, so no column is added for them.
CREATE TABLE IF NOT EXISTS "service_release_policies" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "service_id" uuid NOT NULL REFERENCES "services" ("id") ON DELETE CASCADE,
    "policy" jsonb NOT NULL,
    "version" integer NOT NULL DEFAULT 1,
    "updated_by" text,
    "created_at" timestamp NOT NULL DEFAULT now(),
    "updated_at" timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "service_release_policies_service_uniq"
    ON "service_release_policies" ("service_id");
CREATE INDEX IF NOT EXISTS "service_release_policies_updated_idx"
    ON "service_release_policies" ("updated_at");

-- Deployment rules gain the release/schedule trigger shapes and the evidence of
-- their last match. The contract already carries them; the columns make the
-- evaluator's write durable instead of process-local.
ALTER TABLE "github_deployment_rules"
    ADD COLUMN IF NOT EXISTS "release_pattern" text,
    ADD COLUMN IF NOT EXISTS "schedule" jsonb,
    ADD COLUMN IF NOT EXISTS "trigger_state" jsonb;
