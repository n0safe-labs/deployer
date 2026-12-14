-- 0179_node_drain_states.sql
-- D01 Feature 1: node drain/pause/activate lifecycle with consequence preview.
--
-- ── WHY A ROW AND NOT ONLY THE ENGINE AVAILABILITY ────────────────────────
-- `docker node update --availability` says what the node IS. It cannot say who
-- asked, what the preview showed, or whether the operator confirmed THAT
-- preview. This row is the operator's decision record: last applied state and
-- actor, plus the pending preview's single-use token hash, expiry and snapshot.
-- The token lets the apply call prove the caller confirmed the exact preview
-- that was computed, and a consumed/expired/mismatched token is a refusal,
-- never a silent re-preview.
--
-- ── WHY `IF NOT EXISTS` / IDEMPOTENT ENUM ─────────────────────────────────
-- Following 0178: a restore that already carries operator decisions keeps them;
-- re-running must never reset a draining node to active.

DO $$
BEGIN
    CREATE TYPE "public"."node_drain_state" AS ENUM ('active', 'paused', 'draining');
EXCEPTION
    WHEN duplicate_object THEN NULL;
END
$$;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "node_drain_states" (
    "node_id" text PRIMARY KEY NOT NULL,
    "swarm_node_id" text,
    "state" "public"."node_drain_state" DEFAULT 'active' NOT NULL,
    "previous_state" "public"."node_drain_state",
    "last_action" text,
    "last_actor_user_id" text,
    "last_applied_at" timestamp with time zone,
    "pending_action" text,
    "pending_token_hash" text,
    "pending_token_expires_at" timestamp with time zone,
    "pending_token_consumed_at" timestamp with time zone,
    "preview_snapshot" jsonb,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
