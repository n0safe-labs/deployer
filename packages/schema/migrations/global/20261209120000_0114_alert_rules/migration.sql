-- 0114_alert_rules.sql
-- C04: first-class alert rules, sustained-condition state, ad-hoc silences and
-- the rule that routed a delivery.
--
-- A channel switch answers "does this channel want event Y". A rule answers the
-- question operators actually ask: which condition, on which project/service/
-- environment, at what severity, routed where, after how long and how often. The
-- condition columns are flat because the dispatcher and the screen filter on
-- them; `routing` and `labels` are jsonb because they are lists of ids and a
-- label bag, not relations.
--
-- `notification_deliveries.rule_id` is a soft attribution: a deleted rule never
-- rewrites the ledger, it only clears the link.

CREATE TABLE IF NOT EXISTS "alert_rules" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "name" text NOT NULL,
    "description" text,
    "scope" text NOT NULL,
    "project_id" uuid,
    "service_id" uuid,
    "environment_id" uuid,
    "condition_kind" text NOT NULL,
    "event_type" text,
    "metric" text,
    "comparator" text,
    "threshold" double precision,
    "duration_seconds" integer DEFAULT 0 NOT NULL,
    "severity" text NOT NULL,
    "routing" jsonb DEFAULT '{"channelIds":[],"allChannels":true}'::jsonb NOT NULL,
    "labels" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "cooldown_seconds" integer DEFAULT 900 NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "created_by" text,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL,
    CONSTRAINT "alert_rules_project_id_projects_id_fk"
        FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE cascade,
    CONSTRAINT "alert_rules_service_id_services_id_fk"
        FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE cascade,
    CONSTRAINT "alert_rules_environment_id_environments_id_fk"
        FOREIGN KEY ("environment_id") REFERENCES "environments"("id") ON DELETE set null
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "alert_rules_enabled_idx"
    ON "alert_rules" ("enabled");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "alert_rules_scope_idx"
    ON "alert_rules" ("scope", "project_id", "service_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "alert_rules_condition_idx"
    ON "alert_rules" ("condition_kind", "event_type", "metric");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "alert_rule_states" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "rule_id" uuid NOT NULL,
    "subject_key" text NOT NULL,
    "condition_since" timestamp with time zone NOT NULL,
    "last_value" double precision,
    "last_seen_at" timestamp with time zone NOT NULL,
    "last_notified_at" timestamp with time zone,
    "updated_at" timestamp DEFAULT now() NOT NULL,
    CONSTRAINT "alert_rule_states_rule_id_alert_rules_id_fk"
        FOREIGN KEY ("rule_id") REFERENCES "alert_rules"("id") ON DELETE cascade
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "alert_rule_states_rule_subject_key"
    ON "alert_rule_states" ("rule_id", "subject_key");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "alert_rule_states_rule_idx"
    ON "alert_rule_states" ("rule_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "alert_silences" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "name" text NOT NULL,
    "scope" text NOT NULL,
    "project_id" uuid,
    "service_id" uuid,
    "rule_id" uuid,
    "label_key" text,
    "label_value" text,
    "starts_at" timestamp with time zone NOT NULL,
    "ends_at" timestamp with time zone NOT NULL,
    "reason" text NOT NULL,
    "created_by" text,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL,
    CONSTRAINT "alert_silences_project_id_projects_id_fk"
        FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE cascade,
    CONSTRAINT "alert_silences_service_id_services_id_fk"
        FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE cascade,
    CONSTRAINT "alert_silences_rule_id_alert_rules_id_fk"
        FOREIGN KEY ("rule_id") REFERENCES "alert_rules"("id") ON DELETE cascade
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "alert_silences_window_idx"
    ON "alert_silences" ("starts_at", "ends_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "alert_silences_scope_idx"
    ON "alert_silences" ("scope", "project_id", "service_id", "rule_id");
--> statement-breakpoint

ALTER TABLE "notification_deliveries"
    ADD COLUMN IF NOT EXISTS "rule_id" uuid;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "notification_deliveries_rule_idx"
    ON "notification_deliveries" ("rule_id");
--> statement-breakpoint

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'notification_deliveries_rule_id_alert_rules_id_fk'
    ) THEN
        ALTER TABLE "notification_deliveries"
            ADD CONSTRAINT "notification_deliveries_rule_id_alert_rules_id_fk"
            FOREIGN KEY ("rule_id") REFERENCES "alert_rules"("id") ON DELETE set null;
    END IF;
END $$;
