-- 0197_billing_plan_changes.sql
-- D07: the applied self-serve plan/seat-change ledger. One row per applied
-- change (never for a preview or a refusal), carrying the from/to plan and
-- seat snapshot plus the prorated amount computed at apply time.
--
-- ── WHY A LEDGER BESIDE `billing_subscription` ─────────────────────────────
-- The subscription row is current state (one live row per account); it cannot
-- answer "what did the last changes cost and when did they take effect?"
-- without rewriting history. The apply path updates the subscription through
-- the existing account/Stripe path AND appends one row here, so the history
-- screen reads evidence while the subscription stays the authority.
--
-- ── WHY PLAN IDS ARE PLAIN TEXT ────────────────────────────────────────────
-- A retired plan row must not erase or block a past change. `to_plan_id` /
-- `from_plan_id` are snapshots of what the operator picked; the FK on
-- `billing_subscription.plan_id` still guards the current-state pointer.
--
-- ── WHY THE AMOUNT IS SIGNED ───────────────────────────────────────────────
-- A downgrade proration is a credit (negative). Invoice amounts are
-- non-negative documents; a plan-change proration is a delta, so no
-- non-negative CHECK is placed on it. Seats are integers: a fractional seat
-- cannot be billed (same rule as `billing_subscription.quantity`).

CREATE TABLE IF NOT EXISTS "billing_plan_change" (
    "id"                     uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id"        text NOT NULL,
    "billing_account_id"     uuid NOT NULL,
    "from_plan_id"           text,
    "to_plan_id"             text NOT NULL,
    "from_seats"             integer DEFAULT 0 NOT NULL,
    "to_seats"               integer NOT NULL,
    "prorated_charge_minor"  bigint NOT NULL,
    "currency"               text NOT NULL,
    "effective_at"           timestamp with time zone NOT NULL,
    "provider"               text NOT NULL,
    "audit_ref"              text,
    "actor_user_id"          text,
    "actor_label"            text,
    "created_at"             timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "billing_plan_change_organization_id_organization_id_fk"
        FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
        ON DELETE CASCADE,
    CONSTRAINT "billing_plan_change_billing_account_id_billing_account_id_fk"
        FOREIGN KEY ("billing_account_id") REFERENCES "billing_account"("id")
        ON DELETE CASCADE,
    CONSTRAINT "billing_plan_change_currency_check"
        CHECK ("currency" ~ '^[a-z]{3}$'),
    CONSTRAINT "billing_plan_change_from_seats_check"
        CHECK ("from_seats" >= 0),
    CONSTRAINT "billing_plan_change_to_seats_check"
        CHECK ("to_seats" > 0),
    CONSTRAINT "billing_plan_change_provider_check"
        CHECK ("provider" IN ('manual', 'stripe'))
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "billing_plan_change_org_created_idx"
    ON "billing_plan_change" ("organization_id", "created_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "billing_plan_change_account_created_idx"
    ON "billing_plan_change" ("billing_account_id", "created_at");
