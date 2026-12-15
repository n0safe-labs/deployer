-- 0253_preview_operator_actions.sql
-- F05: append-only operator action ledger for preview controls.
-- See packages/schema/src/global/platform/preview-environment.ts
-- (`previewOperatorActions`).
--
-- One row per operator action (trigger, retry, redeploy, extend, teardown,
-- approve, reject) with the actor, outcome, reason and a non-secret detail map.
-- `preview_id` is SET NULL on delete so deleting a preview keeps the audit row;
-- project/service are snapshots and carry no FK. Indexed for the per-preview and
-- per-service history reads.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Conditional DDL (`IF NOT EXISTS`) in the 0165 style, safe to re-run.

CREATE TABLE IF NOT EXISTS "preview_operator_actions" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "preview_id" uuid,
    "project_id" uuid,
    "service_id" uuid,
    "action" text NOT NULL,
    "actor_id" text NOT NULL,
    "outcome" text NOT NULL,
    "reason" text,
    "detail" jsonb,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "preview_operator_actions_preview_id_fk"
        FOREIGN KEY ("preview_id") REFERENCES "pull_request_previews"("id")
        ON DELETE SET NULL ON UPDATE NO ACTION,
    CONSTRAINT "preview_operator_actions_action_check"
        CHECK ("action" IN ('trigger', 'retry', 'redeploy', 'extend', 'teardown', 'approve', 'reject')),
    CONSTRAINT "preview_operator_actions_outcome_check"
        CHECK ("outcome" IN ('succeeded', 'refused', 'failed'))
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "preview_operator_actions_preview_created_idx"
    ON "preview_operator_actions" ("preview_id", "created_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "preview_operator_actions_service_created_idx"
    ON "preview_operator_actions" ("service_id", "created_at");
