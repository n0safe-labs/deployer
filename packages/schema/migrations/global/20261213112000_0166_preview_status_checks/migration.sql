-- 0166_preview_status_checks.sql
-- C06 — the status check the platform publishes for a pull-request preview.
--
-- ── WHAT THIS TABLE IS ─────────────────────────────────────────────────────
-- One row per `(preview, commit)`: the state the platform computed, the
-- provider-side check id (GitHub's check-run id; null for providers that update
-- by `context`), and the delivery that last wrote it. A provider that cannot be
-- updated in place re-posts with the same `context`; `providerSupportsUpdate`
-- in the client result says which path ran. `refusal_reason` records a typed
-- refusal (missing scope, no status permission) instead of a false success.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Conditional DDL in the 0148/0152 style, safe to re-run on a restored volume.

CREATE TABLE IF NOT EXISTS "preview_status_checks" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "preview_id" uuid NOT NULL,
    "provider" text NOT NULL,
    "repository_full_name" text NOT NULL,
    "commit_sha" text NOT NULL,
    "state" text NOT NULL,
    "context" text DEFAULT 'deployer/preview' NOT NULL,
    "target_url" text,
    "external_check_id" text,
    "delivery_id" text NOT NULL,
    "last_delivery_id" text,
    "refusal_reason" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "preview_status_checks_preview_id_fk"
        FOREIGN KEY ("preview_id") REFERENCES "pull_request_previews"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "preview_status_checks_state_check"
        CHECK ("state" IN ('queued', 'in_progress', 'success', 'failure', 'error'))
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "preview_status_checks_preview_commit_uidx"
    ON "preview_status_checks" ("preview_id", "commit_sha");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "preview_status_checks_external_check_id_idx"
    ON "preview_status_checks" ("external_check_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "preview_status_checks_state_idx"
    ON "preview_status_checks" ("state");
