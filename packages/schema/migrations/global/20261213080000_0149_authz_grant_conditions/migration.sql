-- 0149_authz_grant_conditions.sql
-- C01: one typed condition per grant, beside the untyped JSONB the gate already carries.
--
-- ── WHY THE SIBLING ROW ────────────────────────────────────────────────────
-- `authz_grants.condition` is a compatibility blob. The evaluator needs a fixed
-- vocabulary it can check (`owner`, `environment`, `time`, `ip`) and the editor
-- needs a name, not a JSON parse. One row per grant, cascade-deleted with it.
--
-- ── THE EXISTING CHECK STILL APPLIES ───────────────────────────────────────
-- A deny already requires a non-null `authz_grants.condition`. Writing only the
-- sibling row would fail that CHECK, so the repository writes BOTH: the JSONB
-- `{ kind, ...params, reason }` on the grant and this typed row when a condition
-- was given. This migration deliberately does not weaken the old constraint.
--
-- ── INDEXES ────────────────────────────────────────────────────────────────
-- The expiry index serves "which live grants expire soon" without scanning the
-- revoked history. The live-role unique index makes a second live grant of the
-- same role at the same scope impossible; the writer already revokes before it
-- inserts, so this states the invariant the repository relies on.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Every object is created conditionally. Re-running on a restored volume that
-- kept the DDL but lost the journal is safe; the unique index fails loudly if
-- duplicate live grants were hand-inserted, which is the correct refusal.

CREATE TABLE IF NOT EXISTS "authz_grant_conditions" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "grant_id" uuid NOT NULL,
    "kind" text NOT NULL,
    "params" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "reason" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "authz_grant_conditions_grant_id_key" UNIQUE ("grant_id"),
    CONSTRAINT "authz_grant_conditions_grant_id_authz_grants_id_fk"
        FOREIGN KEY ("grant_id") REFERENCES "authz_grants"("id")
        ON DELETE CASCADE,
    CONSTRAINT "authz_grant_conditions_kind_check"
        CHECK ("kind" IN ('owner', 'environment', 'time', 'ip'))
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "authz_grant_conditions_kind_idx"
    ON "authz_grant_conditions" ("kind");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "authz_grants_expires_at_live_idx"
    ON "authz_grants" ("expires_at")
    WHERE "revoked_at" IS NULL AND "expires_at" IS NOT NULL;
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "authz_grants_live_role_uidx"
    ON "authz_grants" (
        "subject_type",
        "subject_id",
        "role_id",
        "scope_type",
        (COALESCE("scope_id", ''))
    )
    WHERE "revoked_at" IS NULL AND "role_id" IS NOT NULL;
