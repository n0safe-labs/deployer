-- 0165_pull_request_previews.sql
-- C06 — pull-request preview environments.
--
-- ── WHAT THIS TABLE IS ─────────────────────────────────────────────────────
-- The durable state machine of one preview per `(connection, repository, PR,
-- service)`: queued → provisioning → ready | failed → destroying → destroyed,
-- with `skipped` for a PR the deployment rules refused. `delivery_id` is the
-- webhook delivery that created the row and `last_delivery_id` the newest one
-- that changed it; the provider's redelivery is therefore traceable without a
-- second ledger, and the unique index makes the first INSERT the atomic claim.
--
-- `deployment_id` is the real deployment backing the preview (the resource chip
-- reads its status, never a guessed one). `legacy_preview_id` mirrors
-- `preview_environments.id` when the legacy lifecycle provisioned one; it has
-- no FK on purpose — a legacy cleanup must not cascade into this record.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Conditional DDL in the 0148/0152 style, safe to re-run on a restored volume.

CREATE TABLE IF NOT EXISTS "pull_request_previews" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "connection_id" uuid NOT NULL,
    "provider" text NOT NULL,
    "repository_external_id" text,
    "repository_full_name" text NOT NULL,
    "repository_url" text NOT NULL,
    "pull_request_number" integer NOT NULL,
    "head_sha" text NOT NULL,
    "head_branch" text,
    "base_branch" text NOT NULL,
    "base_sha" text,
    "service_id" uuid NOT NULL,
    "project_id" uuid NOT NULL,
    "environment_name" text DEFAULT 'preview' NOT NULL,
    "status" text DEFAULT 'queued' NOT NULL,
    "status_detail" text,
    "preview_name" text NOT NULL,
    "preview_domain" text,
    "preview_url" text,
    "deployment_id" uuid,
    "legacy_preview_id" uuid,
    "ttl_at" timestamp with time zone,
    "closed_at" timestamp with time zone,
    "delivery_id" text NOT NULL,
    "last_delivery_id" text,
    "metadata" jsonb,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "pull_request_previews_connection_id_fk"
        FOREIGN KEY ("connection_id") REFERENCES "git_provider_connections"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "pull_request_previews_service_id_fk"
        FOREIGN KEY ("service_id") REFERENCES "services"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "pull_request_previews_project_id_fk"
        FOREIGN KEY ("project_id") REFERENCES "projects"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "pull_request_previews_deployment_id_fk"
        FOREIGN KEY ("deployment_id") REFERENCES "deployments"("id")
        ON DELETE SET NULL ON UPDATE NO ACTION,
    CONSTRAINT "pull_request_previews_status_check"
        CHECK ("status" IN ('queued', 'provisioning', 'ready', 'failed', 'destroying', 'destroyed', 'skipped')),
    CONSTRAINT "pull_request_previews_pull_request_number_check"
        CHECK ("pull_request_number" > 0)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "pull_request_previews_connection_repo_pr_service_uidx"
    ON "pull_request_previews" ("connection_id", "repository_full_name", "pull_request_number", "service_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "pull_request_previews_service_status_idx"
    ON "pull_request_previews" ("service_id", "status");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "pull_request_previews_deployment_id_idx"
    ON "pull_request_previews" ("deployment_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "pull_request_previews_ttl_at_idx"
    ON "pull_request_previews" ("ttl_at");
