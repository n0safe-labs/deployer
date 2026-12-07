-- 0090_service_patches.sql
-- FEAT-046 / DEPLOY-042: service-owned file overlays applied to the checkout
-- before the builder runs (Dokploy-style "patches").
--
-- One row per relative path. A row adds or replaces a file inside the build
-- context; the content is bounded by contracts-entities (256 KiB per file,
-- 1 MiB per service, max 50 rows) and is never written to a deployment
-- manifest or a log. The unique key makes the saved list a map: replacing a
-- path cannot leave two rows whose order decides the applied bytes.

CREATE TABLE IF NOT EXISTS "service_patches" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "service_id" uuid NOT NULL REFERENCES "services"("id") ON DELETE CASCADE,
    "path" text NOT NULL,
    "content" text NOT NULL,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "service_patches_service_path_uniq"
    ON "service_patches" ("service_id", "path");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "service_patches_service_idx"
    ON "service_patches" ("service_id");
