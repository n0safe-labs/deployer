-- 0396_safe_fault_game_days.sql
-- I06 F4: safe-fault game day drills, fault injections, timeline and audit.
-- Idempotent for restored volumes. No credential or token columns.

CREATE TABLE IF NOT EXISTS "fleet_safe_fault_drills" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "scenario" text NOT NULL,
    "status" text DEFAULT 'planned' NOT NULL,
    "blast_cap" integer NOT NULL,
    "observation_ms" integer NOT NULL,
    "max_backup_age_ms" integer NOT NULL,
    "fault_plan" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "preconditions" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "abort_requested_at" timestamptz,
    "started_at" timestamptz,
    "finished_at" timestamptz,
    "metrics" jsonb,
    "rto_report" jsonb,
    "refusal_code" text,
    "refusal_dependency" text,
    "refusal_manual_path" text,
    "refusal_reason" text,
    "failure_code" text,
    "failure_reason" text,
    "row_version" integer DEFAULT 1 NOT NULL,
    "created_by" text NOT NULL,
    "updated_by" text NOT NULL,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    "updated_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "fleet_safe_fault_drills_status_check"
        CHECK ("status" IN ('planned', 'running', 'observing', 'reverting', 'completed', 'aborted', 'failed', 'revert_failed', 'blocked')),
    CONSTRAINT "fleet_safe_fault_drills_scenario_check"
        CHECK (char_length("scenario") >= 1 AND char_length("scenario") <= 500),
    CONSTRAINT "fleet_safe_fault_drills_blast_cap_check"
        CHECK ("blast_cap" >= 1),
    CONSTRAINT "fleet_safe_fault_drills_observation_ms_check"
        CHECK ("observation_ms" >= 0),
    CONSTRAINT "fleet_safe_fault_drills_max_backup_age_ms_check"
        CHECK ("max_backup_age_ms" >= 0),
    CONSTRAINT "fleet_safe_fault_drills_fault_plan_check"
        CHECK (jsonb_typeof("fault_plan") = 'array'),
    CONSTRAINT "fleet_safe_fault_drills_preconditions_check"
        CHECK (jsonb_typeof("preconditions") = 'object'),
    CONSTRAINT "fleet_safe_fault_drills_row_version_check"
        CHECK ("row_version" >= 1)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fleet_safe_fault_drills_org_created_idx"
    ON "fleet_safe_fault_drills" ("organization_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fleet_safe_fault_drills_org_status_idx"
    ON "fleet_safe_fault_drills" ("organization_id", "status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "fleet_safe_fault_injections" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "drill_id" uuid NOT NULL,
    "sequence" integer NOT NULL,
    "fault_kind" text NOT NULL,
    "target" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "status" text DEFAULT 'planned' NOT NULL,
    "injected_at" timestamptz,
    "reverted_at" timestamptz,
    "detail" jsonb,
    CONSTRAINT "fleet_safe_fault_injections_fault_kind_check"
        CHECK ("fault_kind" IN ('stop_replica', 'kill_pg_task', 'drop_wireguard', 'block_api_door')),
    CONSTRAINT "fleet_safe_fault_injections_status_check"
        CHECK ("status" IN ('planned', 'injected', 'reverted', 'revert_failed', 'failed')),
    CONSTRAINT "fleet_safe_fault_injections_sequence_check"
        CHECK ("sequence" >= 0),
    CONSTRAINT "fleet_safe_fault_injections_target_check"
        CHECK (jsonb_typeof("target") = 'object'),
    CONSTRAINT "fleet_safe_fault_injections_drill_id_fk"
        FOREIGN KEY ("drill_id") REFERENCES "fleet_safe_fault_drills"("id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "fleet_safe_fault_injections_drill_sequence_uidx"
    ON "fleet_safe_fault_injections" ("drill_id", "sequence");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "fleet_safe_fault_timeline" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "drill_id" uuid NOT NULL,
    "sequence" integer NOT NULL,
    "at" timestamptz NOT NULL,
    "kind" text NOT NULL,
    "fault_id" uuid,
    "detail" jsonb,
    CONSTRAINT "fleet_safe_fault_timeline_sequence_check"
        CHECK ("sequence" >= 0),
    CONSTRAINT "fleet_safe_fault_timeline_kind_check"
        CHECK (char_length("kind") >= 1 AND char_length("kind") <= 120),
    CONSTRAINT "fleet_safe_fault_timeline_detail_check"
        CHECK ("detail" IS NULL OR jsonb_typeof("detail") = 'object'),
    CONSTRAINT "fleet_safe_fault_timeline_drill_id_fk"
        FOREIGN KEY ("drill_id") REFERENCES "fleet_safe_fault_drills"("id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "fleet_safe_fault_timeline_drill_sequence_uidx"
    ON "fleet_safe_fault_timeline" ("drill_id", "sequence");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "fleet_safe_fault_audit_events" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "drill_id" uuid,
    "actor_id" text NOT NULL,
    "action" text NOT NULL,
    "detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "fleet_safe_fault_audit_events_actor_check"
        CHECK (char_length("actor_id") >= 1 AND char_length("actor_id") <= 200),
    CONSTRAINT "fleet_safe_fault_audit_events_action_check"
        CHECK (char_length("action") >= 1 AND char_length("action") <= 120),
    CONSTRAINT "fleet_safe_fault_audit_events_detail_check"
        CHECK (jsonb_typeof("detail") = 'object' AND pg_column_size("detail") <= 4096),
    CONSTRAINT "fleet_safe_fault_audit_events_drill_id_fk"
        FOREIGN KEY ("drill_id") REFERENCES "fleet_safe_fault_drills"("id") ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fleet_safe_fault_audit_events_org_created_idx"
    ON "fleet_safe_fault_audit_events" ("organization_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fleet_safe_fault_audit_events_drill_created_idx"
    ON "fleet_safe_fault_audit_events" ("drill_id", "created_at" DESC);
