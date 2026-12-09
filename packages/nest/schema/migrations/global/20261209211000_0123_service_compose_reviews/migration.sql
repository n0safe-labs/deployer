-- 0123_service_compose_reviews.sql
-- Move the compose review gate from the dashboard's localStorage to the server.
--
-- One row per service records WHERE the compose file lives, WHAT a reviewer
-- accepted (`baseline_snapshot` + `reviewed_fingerprint`) and WHAT a later read
-- found (`pending_*`). A pending row blocks a release at deployment execution
-- time (the queue worker), so API, CLI, MCP, webhooks, retries and cascades
-- cannot bypass it.
--
-- `service_config_hash` binds the accepted baseline to the service's compose
-- configuration ({builderId, composeFile, profiles}): a review of one file does
-- not approve a deployment that now builds another.
--
-- Idempotent: CREATE TABLE/INDEX IF NOT EXISTS, so a re-run is a no-op.

CREATE TABLE IF NOT EXISTS "service_compose_reviews" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "service_id" uuid NOT NULL REFERENCES "services" ("id") ON DELETE CASCADE,
    "provider" text NOT NULL DEFAULT 'github',
    "app_id" text NOT NULL DEFAULT '',
    "owner" text NOT NULL,
    "repo" text NOT NULL,
    "branch" text NOT NULL DEFAULT '',
    "path" text NOT NULL,
    "fingerprint" text NOT NULL,
    "reviewed_fingerprint" text NOT NULL,
    "service_config_hash" text NOT NULL DEFAULT '',
    "baseline_snapshot" jsonb NOT NULL,
    "pending_snapshot" jsonb,
    "pending_diff" jsonb,
    "pending_fingerprint" text,
    "pending_at" timestamptz,
    "checked_at" timestamptz,
    "reviewed_at" timestamptz,
    "reviewed_by" text,
    "version" integer NOT NULL DEFAULT 1,
    "created_at" timestamptz NOT NULL DEFAULT now(),
    "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "service_compose_reviews_service_uniq"
    ON "service_compose_reviews" ("service_id");
CREATE INDEX IF NOT EXISTS "service_compose_reviews_updated_idx"
    ON "service_compose_reviews" ("updated_at");
CREATE INDEX IF NOT EXISTS "service_compose_reviews_source_idx"
    ON "service_compose_reviews" ("owner", "repo", "branch", "path");
