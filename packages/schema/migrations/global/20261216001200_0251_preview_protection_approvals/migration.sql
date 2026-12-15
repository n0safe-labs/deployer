-- 0251_preview_protection_approvals.sql
-- F05: preview approval queue and protection/access state.
-- See packages/schema/src/global/platform/preview-environment.ts
-- (`previewApprovals` and `previewAccessStates`).
--
-- ── APPROVALS ──────────────────────────────────────────────────────────────
-- One row per approval request for a preview that opts into approval. A partial
-- unique index keeps at most one pending request per preview, so a redelivered
-- webhook cannot open two queue entries. Decided rows remain as the audit trail.
--
-- ── ACCESS STATES ──────────────────────────────────────────────────────────
-- One row per preview records the protection mode (none / sign-in / token), the
-- state of enforcement and a hash of the link token (never the token itself).
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Conditional DDL (`IF NOT EXISTS`) in the 0165 style, safe to re-run.

CREATE TABLE IF NOT EXISTS "preview_approvals" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "preview_id" uuid NOT NULL,
    "project_id" uuid NOT NULL,
    "service_id" uuid NOT NULL,
    "status" text DEFAULT 'pending' NOT NULL,
    "requested_by" text NOT NULL,
    "requested_delivery_id" text,
    "decided_by" text,
    "decided_at" timestamp with time zone,
    "decision_reason" text,
    "head_sha" text NOT NULL,
    "pull_request_number" integer NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "preview_approvals_preview_id_fk"
        FOREIGN KEY ("preview_id") REFERENCES "pull_request_previews"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "preview_approvals_project_id_fk"
        FOREIGN KEY ("project_id") REFERENCES "projects"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "preview_approvals_service_id_fk"
        FOREIGN KEY ("service_id") REFERENCES "services"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "preview_approvals_status_check"
        CHECK ("status" IN ('pending', 'approved', 'rejected', 'withdrawn')),
    CONSTRAINT "preview_approvals_pull_request_number_check"
        CHECK ("pull_request_number" > 0)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "preview_approvals_pending_preview_uidx"
    ON "preview_approvals" ("preview_id") WHERE "status" = 'pending';
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "preview_approvals_project_status_idx"
    ON "preview_approvals" ("project_id", "status");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "preview_approvals_service_status_idx"
    ON "preview_approvals" ("service_id", "status");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "preview_access_states" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "preview_id" uuid NOT NULL,
    "mode" text DEFAULT 'none' NOT NULL,
    "status" text DEFAULT 'pending' NOT NULL,
    "enforced" boolean DEFAULT false NOT NULL,
    "reason" text,
    "token_hash" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "preview_access_states_preview_id_fk"
        FOREIGN KEY ("preview_id") REFERENCES "pull_request_previews"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "preview_access_states_mode_check"
        CHECK ("mode" IN ('none', 'sign-in', 'token')),
    CONSTRAINT "preview_access_states_status_check"
        CHECK ("status" IN ('active', 'pending', 'refused'))
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "preview_access_states_preview_id_uidx"
    ON "preview_access_states" ("preview_id");
