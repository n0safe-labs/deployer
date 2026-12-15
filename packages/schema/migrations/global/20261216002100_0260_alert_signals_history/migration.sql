-- 0260_alert_signals_history.sql
-- F08: alert evaluator coverage + persisted match/test history.
-- See packages/schema/src/global/platform/alert-evaluator.ts.
--
-- ── WHAT CHANGES ────────────────────────────────────────────────────────────
-- 1. `alert_rule_conditions.kind` accepts the full signal vocabulary already
--    known by `alert_rules.condition_kind`: metric, health, slo, budget,
--    engine. The old CHECK only allowed the first three. Existing legacy
--    signal rules without condition rows are backfilled below so they are
--    evaluated by the real signal adapters instead of only the platform pass.
-- 2. `alert_rule_condition_states` gains `subject_key` so one condition can
--    hold independently for every service/project/platform subject a
--    project/platform rule resolves. Existing rows belonged to service-scoped
--    rules and are backfilled to `service:<rule.service_id>`; the unique key
--    becomes (rule_id, condition_id, subject_key).
-- 3. `alert_evaluator_state` persists the last tick's structured not-checked
--    facts and the platform source lists, so a restart/peer replica does not
--    forget that a source could not be read.
-- 4. `alert_rule_matches` stores bounded match history (rule snapshot fields,
--    subject/resource keys, condition, title, message, since, fired and
--    evaluated_at). `alert_rule_test_runs` stores dry-run previews (input,
--    result, source notChecked, actor, rule snapshot/name, evaluated_at).
--    Repository writes prune both tables to bounded retention/row counts.
--
-- These are PLATFORM rows (like the 0130 alerting tables), not tenant rows:
-- no `organization_id`. A deleted rule nulls `rule_id`; the snapshot columns
-- keep the history readable.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- Every object is created conditionally, the constraint is dropped before it
-- is re-added, and existing state backfills are guarded by `subject_key IS
-- NULL`. A restored volume that kept the DDL can re-run this safely.

ALTER TABLE "alert_rule_conditions"
    DROP CONSTRAINT IF EXISTS "alert_rule_conditions_kind_check";
--> statement-breakpoint

ALTER TABLE "alert_rule_conditions"
    ADD CONSTRAINT "alert_rule_conditions_kind_check"
    CHECK ("kind" IN ('metric', 'health', 'slo', 'budget', 'engine'));
--> statement-breakpoint

-- Existing single-condition signal rules become adapter-evaluated: synthesize
-- one condition row for every non-event `alert_rules` row with a metric key
-- (not platform-derived `platform.alert.*`), a numeric comparator/threshold and
-- no condition rows yet. Event rules and `platform.alert.*` rules keep zero
-- rows and stay on the legacy event/platform pass. Re-running is a no-op via
-- the NOT EXISTS guard (and ON CONFLICT DO NOTHING against the unique key).
INSERT INTO "alert_rule_conditions" (
    "id",
    "rule_id",
    "position",
    "kind",
    "metric",
    "comparator",
    "threshold",
    "duration_seconds",
    "enabled",
    "created_at"
)
SELECT
    gen_random_uuid(),
    r."id",
    0,
    r."condition_kind",
    r."metric",
    r."comparator",
    r."threshold",
    r."duration_seconds",
    true,
    now()
FROM "alert_rules" AS r
WHERE r."condition_kind" <> 'event'
  AND r."metric" IS NOT NULL
  AND trim(r."metric") <> ''
  AND r."comparator" IS NOT NULL
  AND r."threshold" IS NOT NULL
  AND r."metric" NOT LIKE 'platform.alert.%'
  AND NOT EXISTS (
      SELECT 1
      FROM "alert_rule_conditions" AS c
      WHERE c."rule_id" = r."id"
  )
ON CONFLICT DO NOTHING;
--> statement-breakpoint

ALTER TABLE "alert_rule_condition_states"
    ADD COLUMN IF NOT EXISTS "subject_key" text;
--> statement-breakpoint

-- Every pre-0260 condition row belonged to a service-scoped rule (the old
-- evaluator refused other scopes). Backfill the explicit subject key; the
-- fallback keeps a hand-inserted orphan row valid instead of failing NOT NULL.
UPDATE "alert_rule_condition_states" AS s
SET "subject_key" = CASE
        WHEN r."service_id" IS NOT NULL
            THEN 'service:' || r."service_id"::text
        ELSE 'rule:' || s."rule_id"::text
    END
FROM "alert_rules" AS r
WHERE r."id" = s."rule_id"
  AND s."subject_key" IS NULL;
--> statement-breakpoint

UPDATE "alert_rule_condition_states"
SET "subject_key" = 'rule:' || "rule_id"::text
WHERE "subject_key" IS NULL;
--> statement-breakpoint

ALTER TABLE "alert_rule_condition_states"
    ALTER COLUMN "subject_key" SET NOT NULL;
--> statement-breakpoint

DROP INDEX IF EXISTS "alert_rule_condition_states_rule_condition_uniq";
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "alert_rule_condition_states_rule_condition_subject_uniq"
    ON "alert_rule_condition_states" ("rule_id", "condition_id", "subject_key");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "alert_rule_condition_states_rule_subject_idx"
    ON "alert_rule_condition_states" ("rule_id", "subject_key");
--> statement-breakpoint

ALTER TABLE "alert_evaluator_state"
    ADD COLUMN IF NOT EXISTS "last_not_checked" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint

ALTER TABLE "alert_evaluator_state"
    ADD COLUMN IF NOT EXISTS "last_platform_not_checked" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint

ALTER TABLE "alert_evaluator_state"
    ADD COLUMN IF NOT EXISTS "last_platform_denied" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "alert_rule_matches" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "rule_id" uuid,
    "rule_name" text NOT NULL,
    "rule_scope" text NOT NULL,
    "severity" text NOT NULL,
    "source" text NOT NULL,
    "condition" text NOT NULL,
    "subject_key" text NOT NULL,
    "resource_key" text NOT NULL,
    "title" text NOT NULL,
    "message" text NOT NULL,
    "since" timestamp with time zone,
    "fired" boolean DEFAULT false NOT NULL,
    "evaluated_at" timestamp with time zone NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "alert_rule_matches_rule_id_alert_rules_id_fk"
        FOREIGN KEY ("rule_id") REFERENCES "alert_rules"("id")
        ON DELETE set null ON UPDATE no action,
    CONSTRAINT "alert_rule_matches_rule_scope_check"
        CHECK ("rule_scope" IN ('platform', 'project', 'service')),
    CONSTRAINT "alert_rule_matches_severity_check"
        CHECK ("severity" IN ('critical', 'warning', 'info')),
    CONSTRAINT "alert_rule_matches_source_check"
        CHECK ("source" IN ('metric', 'health', 'slo', 'budget', 'engine'))
);
--> statement-breakpoint

-- One row per rule/subject/condition episode and fired transition; a repeated
-- evaluator tick for the same episode is deduped with ON CONFLICT DO NOTHING.
CREATE UNIQUE INDEX IF NOT EXISTS "alert_rule_matches_rule_subject_since_fired_uniq"
    ON "alert_rule_matches" ("rule_id", "subject_key", "since", "fired");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "alert_rule_matches_evaluated_idx"
    ON "alert_rule_matches" ("evaluated_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "alert_rule_matches_rule_evaluated_idx"
    ON "alert_rule_matches" ("rule_id", "evaluated_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "alert_rule_matches_source_evaluated_idx"
    ON "alert_rule_matches" ("source", "evaluated_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "alert_rule_test_runs" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "rule_id" uuid,
    "rule_name" text NOT NULL,
    "mode" text DEFAULT 'saved' NOT NULL,
    "actor_user_id" text,
    "actor_label" text,
    "input" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "result" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "not_checked" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "evaluated_at" timestamp with time zone NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "alert_rule_test_runs_rule_id_alert_rules_id_fk"
        FOREIGN KEY ("rule_id") REFERENCES "alert_rules"("id")
        ON DELETE set null ON UPDATE no action,
    CONSTRAINT "alert_rule_test_runs_mode_check"
        CHECK ("mode" IN ('saved', 'draft'))
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "alert_rule_test_runs_evaluated_idx"
    ON "alert_rule_test_runs" ("evaluated_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "alert_rule_test_runs_rule_idx"
    ON "alert_rule_test_runs" ("rule_id");
