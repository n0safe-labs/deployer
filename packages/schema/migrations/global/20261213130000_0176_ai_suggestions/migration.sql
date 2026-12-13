-- 0176_ai_suggestions.sql
-- C10: the persisted, advisory-only AI suggestions and the evidence they cite.
--
-- ── WHY A ROW PER REQUEST, REFUSALS INCLUDED ───────────────────────────────
-- The assistant never acts. What it produced is evidence, and evidence has to
-- survive the tab that asked for it: an operator quotes a suggestion in an
-- incident review, or compares it with what actually happened. A refused
-- request is part of that history (the kill switch was on, no provider was
-- configured), so it gets a row too, with a `refusal_code` and no text.
--
-- ── WHY ONLY THE SANITIZED EVIDENCE IS STORED ─────────────────────────────
-- Logs and incident timelines can contain tokens, passwords and private keys.
-- The server redacts before the payload reaches a provider AND before this row
-- is written, so what is stored is exactly what the model saw. The raw prompt
-- is not stored either: `prompt_hash` plus the evidence reproduces the request
-- for comparison, while a prompt archive would duplicate the secret-bearing
-- payload the redactor just removed. `input_ref` keeps ids, hashes and counts,
-- never the pasted excerpt.
--
-- ── WHY TOKENS AND COST ARE NULLABLE ──────────────────────────────────────
-- A provider may omit usage and an operator may not have set a price. Zero
-- would claim a measurement that was never made; NULL says unknown, and the
-- usage summary reports how many attempts were unknown instead of summing them.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Every object is created conditionally, so a restored volume that still has the
-- DDL but lost the migration journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "ai_suggestions" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "kind" text NOT NULL,
    "input_kind" text NOT NULL,
    "input_ref" jsonb NOT NULL,
    "input_hash" text NOT NULL,
    "actor_id" text NOT NULL,
    "provider" text NOT NULL,
    "model" text NOT NULL,
    "status" text NOT NULL,
    "refusal_code" text,
    "suggestion" text,
    "evidence" jsonb,
    "prompt_chars" integer NOT NULL,
    "redaction_count" integer DEFAULT 0 NOT NULL,
    "truncated" boolean DEFAULT false NOT NULL,
    "prompt_hash" text,
    "prompt_tokens" integer,
    "completion_tokens" integer,
    "latency_ms" integer NOT NULL,
    "cost_usd" numeric(14, 6),
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "ai_suggestions_actor_id_user_id_fk"
        FOREIGN KEY ("actor_id") REFERENCES "user"("id") ON DELETE CASCADE,
    CONSTRAINT "ai_suggestions_status_check"
        CHECK ("status" IN ('succeeded', 'refused', 'failed'))
);

-- "My recent suggestions", newest first.
CREATE INDEX IF NOT EXISTS "ai_suggestions_actor_created_idx"
    ON "ai_suggestions" ("actor_id", "created_at");

-- "Has this request already been answered?" and the input filter.
CREATE INDEX IF NOT EXISTS "ai_suggestions_kind_hash_idx"
    ON "ai_suggestions" ("input_kind", "input_hash");

-- Retention and the platform-wide recent list.
CREATE INDEX IF NOT EXISTS "ai_suggestions_created_idx"
    ON "ai_suggestions" ("created_at");
