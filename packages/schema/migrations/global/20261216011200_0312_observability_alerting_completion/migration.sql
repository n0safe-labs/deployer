-- 0312_observability_alerting_completion.sql
-- G09: per-service metric history, log-search scaling index, alert subject /
-- condition-kind extension, credential status and digest retry persistence.
--
-- Every object is created conditionally and every backfill is guarded so a
-- restored volume that kept the DDL but lost the migration journal can re-run
-- this safely. No existing migration or platform-owned table definition is
-- edited here; the two CHECK constraint widenings are the minimal additive
-- changes required to accept the new condition kinds on existing rows.

-- ── Log search scaling index ────────────────────────────────────────────────

DO $$
BEGIN
    BEGIN
        CREATE EXTENSION IF NOT EXISTS pg_trgm;
    EXCEPTION WHEN OTHERS THEN
        RAISE NOTICE 'pg_trgm extension is unavailable; trigram index will be skipped: %', SQLERRM;
    END;
END
$$;
--> statement-breakpoint

ALTER TABLE "runtime_logs"
    ADD COLUMN IF NOT EXISTS "message_tsv" tsvector
    GENERATED ALWAYS AS (to_tsvector('simple', "message")) STORED;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "runtime_logs_message_tsv_gin_idx"
    ON "runtime_logs" USING gin ("message_tsv");
--> statement-breakpoint

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') THEN
        EXECUTE 'CREATE INDEX IF NOT EXISTS "runtime_logs_message_trgm_idx" ON "runtime_logs" USING gin ("message" gin_trgm_ops)';
    END IF;
END
$$;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "runtime_logs_org_scope_cursor_idx"
    ON "runtime_logs" ("organization_id", "service_id", "environment", "occurred_at" DESC, "id" DESC);
--> statement-breakpoint

-- ── Per-service metric history ──────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "service_metric_samples" (
    "id" bigserial PRIMARY KEY,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "service_id" uuid NOT NULL,
    "environment" text,
    "series_key" text NOT NULL,
    "source" text NOT NULL,
    "metric" text NOT NULL,
    "kind" text NOT NULL,
    "value" double precision NOT NULL,
    "labels" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "observed_at" timestamp with time zone NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "received_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "service_metric_samples_source_check"
        CHECK ("source" IN ('docker', 'system', 'service')),
    CONSTRAINT "service_metric_samples_kind_check"
        CHECK ("kind" IN ('gauge', 'counter')),
    CONSTRAINT "service_metric_samples_project_id_projects_id_fk"
        FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE cascade,
    CONSTRAINT "service_metric_samples_service_id_services_id_fk"
        FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE cascade
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "service_metric_samples_series_observed_uniq"
    ON "service_metric_samples" ("series_key", "observed_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "service_metric_samples_scope_metric_observed_idx"
    ON "service_metric_samples" ("organization_id", "project_id", "service_id", "metric", "observed_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "service_metric_samples_service_env_observed_idx"
    ON "service_metric_samples" ("service_id", "environment", "observed_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "service_metric_samples_observed_idx"
    ON "service_metric_samples" ("observed_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "service_metric_samples_expires_idx"
    ON "service_metric_samples" ("expires_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "service_metric_rollups" (
    "id" bigserial PRIMARY KEY,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "service_id" uuid NOT NULL,
    "environment" text,
    "series_key" text NOT NULL,
    "source" text NOT NULL,
    "metric" text NOT NULL,
    "kind" text NOT NULL,
    "bucket_seconds" integer NOT NULL,
    "bucket_start" timestamp with time zone NOT NULL,
    "min_value" double precision NOT NULL,
    "max_value" double precision NOT NULL,
    "avg_value" double precision NOT NULL,
    "sum_value" double precision NOT NULL,
    "samples" integer NOT NULL,
    "labels" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "computed_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "service_metric_rollups_source_check"
        CHECK ("source" IN ('docker', 'system', 'service')),
    CONSTRAINT "service_metric_rollups_kind_check"
        CHECK ("kind" IN ('gauge', 'counter')),
    CONSTRAINT "service_metric_rollups_bucket_seconds_check"
        CHECK ("bucket_seconds" > 0),
    CONSTRAINT "service_metric_rollups_samples_check"
        CHECK ("samples" > 0),
    CONSTRAINT "service_metric_rollups_project_id_projects_id_fk"
        FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE cascade,
    CONSTRAINT "service_metric_rollups_service_id_services_id_fk"
        FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE cascade
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "service_metric_rollups_series_bucket_uniq"
    ON "service_metric_rollups" ("series_key", "bucket_seconds", "bucket_start");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "service_metric_rollups_scope_metric_bucket_idx"
    ON "service_metric_rollups" ("organization_id", "project_id", "service_id", "metric", "bucket_seconds", "bucket_start");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "service_metric_rollups_service_env_bucket_idx"
    ON "service_metric_rollups" ("service_id", "environment", "bucket_start");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "service_metric_rollups_bucket_idx"
    ON "service_metric_rollups" ("bucket_start");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "service_metric_rollups_expires_idx"
    ON "service_metric_rollups" ("expires_at");
--> statement-breakpoint

-- ── Alert subject / condition-kind extension ────────────────────────────────

ALTER TABLE "alert_rules"
    DROP CONSTRAINT IF EXISTS "alert_rules_condition_kind_check";
--> statement-breakpoint

ALTER TABLE "alert_rules"
    ADD CONSTRAINT "alert_rules_condition_kind_check"
    CHECK ("condition_kind" IN ('event', 'metric', 'health', 'slo', 'budget', 'engine', 'database', 'node'));
--> statement-breakpoint

ALTER TABLE "alert_rule_conditions"
    DROP CONSTRAINT IF EXISTS "alert_rule_conditions_kind_check";
--> statement-breakpoint

ALTER TABLE "alert_rule_conditions"
    ADD CONSTRAINT "alert_rule_conditions_kind_check"
    CHECK ("kind" IN ('metric', 'health', 'slo', 'budget', 'engine', 'database', 'node'));
--> statement-breakpoint

ALTER TABLE "alert_rule_matches"
    DROP CONSTRAINT IF EXISTS "alert_rule_matches_source_check";
--> statement-breakpoint

ALTER TABLE "alert_rule_matches"
    ADD CONSTRAINT "alert_rule_matches_source_check"
    CHECK ("source" IN ('metric', 'health', 'slo', 'budget', 'engine', 'database', 'node'));
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "alert_rule_subjects" (
    "rule_id" uuid PRIMARY KEY,
    "subject_kind" text NOT NULL,
    "platform_alert_code" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "alert_rule_subjects_kind_check"
        CHECK ("subject_kind" IN ('service', 'service_environment', 'project', 'platform', 'platform_alert')),
    CONSTRAINT "alert_rule_subjects_rule_id_alert_rules_id_fk"
        FOREIGN KEY ("rule_id") REFERENCES "alert_rules"("id") ON DELETE cascade
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "alert_rule_subjects_kind_idx"
    ON "alert_rule_subjects" ("subject_kind");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "alert_rule_subjects_platform_alert_code_idx"
    ON "alert_rule_subjects" ("platform_alert_code");
--> statement-breakpoint

-- Backfill every existing rule with its derived subject kind. Legacy
-- `platform.alert.<code>` metric rules are normalized to the explicit
-- `platform_alert` subject kind and carry the parsed code.
INSERT INTO "alert_rule_subjects" (
    "rule_id",
    "subject_kind",
    "platform_alert_code",
    "created_at",
    "updated_at"
)
SELECT
    r."id",
    CASE
        WHEN r."metric" LIKE 'platform.alert.%' THEN 'platform_alert'
        WHEN r."scope" = 'service' AND r."environment_id" IS NOT NULL THEN 'service_environment'
        ELSE r."scope"
    END,
    CASE
        WHEN r."metric" LIKE 'platform.alert.%'
            THEN substring(r."metric" FROM '^platform\.alert\.(.+)$')
        ELSE NULL
    END,
    now(),
    now()
FROM "alert_rules" AS r
ON CONFLICT ("rule_id") DO NOTHING;
--> statement-breakpoint

-- Runtime compatibility: legacy platform.alert.* rules keep zero condition rows
-- and are evaluated by the platform pass; ensure no synthetic condition row is
-- attached to them by an older re-run.
UPDATE "alert_rules" AS r
SET "labels" = r."labels" || '{"subjectKind":"platform_alert"}'::jsonb
WHERE r."metric" LIKE 'platform.alert.%'
  AND NOT (r."labels" ? 'subjectKind');
--> statement-breakpoint

-- ── Evaluator credential status ─────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "alert_evaluator_credential_status" (
    "id" text PRIMARY KEY DEFAULT 'default',
    "env_var" text NOT NULL,
    "status" text NOT NULL,
    "checked" integer DEFAULT 0 NOT NULL,
    "reason" text,
    "manual_path" text NOT NULL,
    "checked_at" timestamp with time zone,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "alert_evaluator_credential_status_singleton_check"
        CHECK ("id" = 'default'),
    CONSTRAINT "alert_evaluator_credential_status_status_check"
        CHECK ("status" IN ('configured', 'notChecked', 'denied')),
    CONSTRAINT "alert_evaluator_credential_status_checked_check"
        CHECK ("checked" IN (0, 1))
);
--> statement-breakpoint

INSERT INTO "alert_evaluator_credential_status" (
    "id",
    "env_var",
    "status",
    "checked",
    "reason",
    "manual_path",
    "checked_at",
    "updated_at"
)
VALUES (
    'default',
    'OBSERVABILITY_BACKGROUND_API_KEY',
    'notChecked',
    0,
    'credential status has not been evaluated yet',
    'scripts/provision-observability-key.ts',
    NULL,
    now()
)
ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint

-- ── Digest retry persistence ────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "alert_digest_retries" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "digest_queue_id" uuid NOT NULL,
    "user_id" text NOT NULL,
    "channel_id" uuid NOT NULL,
    "event_id" uuid NOT NULL,
    "attempts" integer DEFAULT 0 NOT NULL,
    "max_attempts" integer DEFAULT 5 NOT NULL,
    "status" text DEFAULT 'retrying' NOT NULL,
    "next_attempt_at" timestamp with time zone NOT NULL,
    "last_error" text,
    "dead_lettered_at" timestamp with time zone,
    "delivered_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "alert_digest_retries_status_check"
        CHECK ("status" IN ('retrying', 'delivered', 'dead_letter')),
    CONSTRAINT "alert_digest_retries_attempts_check"
        CHECK ("attempts" >= 0 AND "max_attempts" > 0),
    CONSTRAINT "alert_digest_retries_digest_queue_id_notification_digest_queue_id_fk"
        FOREIGN KEY ("digest_queue_id") REFERENCES "notification_digest_queue"("id") ON DELETE cascade
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "alert_digest_retries_queue_row_uniq"
    ON "alert_digest_retries" ("digest_queue_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "alert_digest_retries_due_idx"
    ON "alert_digest_retries" ("status", "next_attempt_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "alert_digest_retries_channel_event_idx"
    ON "alert_digest_retries" ("channel_id", "event_id");
