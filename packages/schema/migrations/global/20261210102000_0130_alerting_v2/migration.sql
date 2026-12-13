-- 0130_alerting_v2.sql
-- Platform infrastructure: multi-condition alert rules, their per-condition
-- duration state, the per-rule escalation binding and the evaluator's singleton
-- heartbeat/lease.
--
-- These are PLATFORM rows, not tenant rows: no `organization_id`. A rule's scope
-- (project/service) stays on `alert_rules`; these tables only extend it.
--
-- ── CONDITIONS ARE ANDED ───────────────────────────────────────────────────
-- `alert_rule_conditions` is ADDITIVE to the flat condition columns on
-- `alert_rules` (`condition_kind`, `metric`, `comparator`, `threshold`,
-- `duration_seconds`). A rule with NO condition rows keeps the legacy
-- single-condition path exactly as before; a rule with rows fires only when
-- EVERY enabled row holds. `position` is the evaluation order and is unique per
-- rule; `enabled = false` parks one condition without deleting it.
--
-- ── THE EVALUATOR RUNS IN svc-bff ON A LEASE ──────────────────────────────
-- `alert_evaluator_state` is a single row (id = 'default'). A replica that holds
-- an unexpired lease evaluates; peers wait. A STALE lease
-- (`lease_expires_at < now()`) means NOBODY is evaluating, so the evaluator is
-- DOWN — not healthy. `last_success_at`, not `last_finished_at`, is the only
-- field a freshness check may treat as proof of work.
--
-- ── THE ESCALATION BINDING IS STORED, NOT YET HONOURED ────────────────────
-- `alert_rule_escalation_bindings` records the policy an operator picked for a
-- rule. The escalation worker resolves it through the delivery ledger (the
-- incident carries no rule id); an unbound rule keeps the DEFAULT policy.
--
-- ── PER-CONDITION DURATION STATE ──────────────────────────────────────────
-- `alert_rule_condition_states` is the instant ONE condition first held; the
-- rule's own `alert_rule_states` row stays the GROUP clock (when the whole
-- conjunction first held). A condition that stops holding deletes its state
-- row, so the next hold starts a fresh duration clock.

CREATE TABLE IF NOT EXISTS "alert_rule_conditions" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "rule_id" uuid NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    "kind" text DEFAULT 'metric' NOT NULL,
    "metric" text NOT NULL,
    "comparator" text NOT NULL,
    "threshold" double precision NOT NULL,
    "duration_seconds" integer DEFAULT 0 NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "alert_rule_conditions_kind_check"
        CHECK ("kind" IN ('metric', 'health', 'slo')),
    CONSTRAINT "alert_rule_conditions_comparator_check"
        CHECK ("comparator" IN ('gt', 'gte', 'lt', 'lte', 'eq', 'neq')),
    CONSTRAINT "alert_rule_conditions_rule_id_alert_rules_id_fk"
        FOREIGN KEY ("rule_id") REFERENCES "alert_rules"("id") ON DELETE cascade
);
--> statement-breakpoint

-- The evaluator reads one rule's conditions in order; unique so a reorder
-- cannot leave two rows claiming the same slot.
CREATE UNIQUE INDEX IF NOT EXISTS "alert_rule_conditions_rule_position_key"
    ON "alert_rule_conditions" ("rule_id", "position");
--> statement-breakpoint

-- The cascade from a deleted rule and the per-rule read.
CREATE INDEX IF NOT EXISTS "alert_rule_conditions_rule_idx"
    ON "alert_rule_conditions" ("rule_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "alert_rule_condition_states" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "rule_id" uuid NOT NULL,
    "condition_id" uuid NOT NULL,
    "condition_since" timestamp with time zone NOT NULL,
    "last_value" double precision,
    "last_seen_at" timestamp with time zone NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "alert_rule_condition_states_rule_id_alert_rules_id_fk"
        FOREIGN KEY ("rule_id") REFERENCES "alert_rules"("id") ON DELETE cascade,
    CONSTRAINT "alert_rule_condition_states_condition_id_alert_rule_conditions_id_fk"
        FOREIGN KEY ("condition_id") REFERENCES "alert_rule_conditions"("id")
        ON DELETE cascade
);
--> statement-breakpoint

-- One row per (rule, condition) is the dedupe guarantee.
CREATE UNIQUE INDEX IF NOT EXISTS "alert_rule_condition_states_rule_condition_uniq"
    ON "alert_rule_condition_states" ("rule_id", "condition_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "alert_rule_condition_states_rule_idx"
    ON "alert_rule_condition_states" ("rule_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "alert_rule_escalation_bindings" (
    "rule_id" uuid PRIMARY KEY NOT NULL,
    "escalation_policy_id" uuid NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "alert_rule_escalation_bindings_rule_id_alert_rules_id_fk"
        FOREIGN KEY ("rule_id") REFERENCES "alert_rules"("id") ON DELETE cascade,
    CONSTRAINT "alert_rule_escalation_bindings_escalation_policy_id_notification_escalation_policies_id_fk"
        FOREIGN KEY ("escalation_policy_id")
        REFERENCES "notification_escalation_policies"("id") ON DELETE cascade
);
--> statement-breakpoint

-- A deleted policy must find its bindings without a table scan.
CREATE INDEX IF NOT EXISTS "alert_rule_escalation_bindings_policy_idx"
    ON "alert_rule_escalation_bindings" ("escalation_policy_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "alert_evaluator_state" (
    "id" text PRIMARY KEY DEFAULT 'default' NOT NULL,
    "last_started_at" timestamp with time zone,
    "last_finished_at" timestamp with time zone,
    "last_success_at" timestamp with time zone,
    "last_error" text,
    "evaluated_rules" integer DEFAULT 0 NOT NULL,
    "active_matches" integer DEFAULT 0 NOT NULL,
    -- Bounded snapshot (at most 100) of the matches the last run fired, so the
    -- alerts screen can show them without running an evaluation. It is a
    -- snapshot, not a history; `[]` means "the last run fired none", and a run
    -- that never finished is `last_finished_at IS NULL`, never an empty array.
    "last_matches" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "lease_owner" text,
    "lease_expires_at" timestamp with time zone,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "alert_evaluator_state_singleton_check"
        CHECK ("id" = 'default')
);
--> statement-breakpoint

-- The singleton exists before the first tick, so a heartbeat read never has to
-- distinguish "no row" from "never ran".
INSERT INTO "alert_evaluator_state" ("id") VALUES ('default')
    ON CONFLICT ("id") DO NOTHING;
