-- 0177_ai_usage_events.sql
-- C10: one ledger row per AI attempt, including the attempts that never left
-- the BFF (kill switch, unconfigured provider) and the ones that failed.
--
-- ── WHY REFUSALS ARE LEDGER ROWS, NOT OMISSIONS ────────────────────────────
-- "How much did the assistant cost" and "why did it refuse" are the same ledger
-- read from two angles. A refusal before any provider call is still an attempt
-- the operator made. Recording it with zero/null tokens (not a missing row)
-- keeps the counts honest and lets the screen explain the kill switch without a
-- second table.
--
-- ── WHY COST AND TOKENS ARE NULLABLE ──────────────────────────────────────
-- Usage reporting is optional in both wire formats (OpenAI-compatible and
-- Anthropic), and a price is a platform choice that may not exist yet. A NULL
-- is the only truthful value; a 0 would read as a measured free request.
--
-- ── WHY THE SUGGESTION LINK IS NULLABLE ───────────────────────────────────
-- An attempt can be refused before a suggestion row exists, and a provider
-- failure is recorded on the attempt even if the suggestion row was never
-- written. `ON DELETE SET NULL` keeps the ledger append-only when a suggestion
-- is removed by retention: the attempt is never deleted with it.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Every object is created conditionally, so a restored volume that still has
-- the DDL but lost the migration journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "ai_usage_events" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "suggestion_id" uuid,
    "actor_id" text NOT NULL,
    "kind" text NOT NULL,
    "provider" text NOT NULL,
    "model" text NOT NULL,
    "input_tokens" integer,
    "output_tokens" integer,
    "cost_usd" numeric(14, 6),
    "latency_ms" integer NOT NULL,
    "outcome" text NOT NULL,
    "refusal_code" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "ai_usage_events_suggestion_id_ai_suggestions_id_fk"
        FOREIGN KEY ("suggestion_id") REFERENCES "ai_suggestions"("id")
        ON DELETE SET NULL,
    CONSTRAINT "ai_usage_events_actor_id_user_id_fk"
        FOREIGN KEY ("actor_id") REFERENCES "user"("id") ON DELETE CASCADE,
    CONSTRAINT "ai_usage_events_outcome_check"
        CHECK ("outcome" IN ('succeeded', 'refused', 'failed'))
);

-- The platform/usage window reads newest first.
CREATE INDEX IF NOT EXISTS "ai_usage_events_created_idx"
    ON "ai_usage_events" ("created_at");

-- "What did this person spend?" and their recent attempts.
CREATE INDEX IF NOT EXISTS "ai_usage_events_actor_created_idx"
    ON "ai_usage_events" ("actor_id", "created_at");

-- The detail of one suggestion's attempts.
CREATE INDEX IF NOT EXISTS "ai_usage_events_suggestion_idx"
    ON "ai_usage_events" ("suggestion_id");
