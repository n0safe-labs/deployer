-- 0358_fleet_failover_execution.sql
-- H09 F1: multi-region failover execution ledger, persisted preflight/step
-- checkpoints, idempotency records, audit trail and game-day drills.
-- Idempotent for restored volumes.

CREATE TABLE IF NOT EXISTS "fleet_failover_executions" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "scope_key" text NOT NULL,
    "environment_id" uuid,
    "project_id" uuid,
    "from_region" text NOT NULL,
    "to_region" text NOT NULL,
    "mode" text NOT NULL,
    "status" text NOT NULL,
    "simulation" boolean DEFAULT false NOT NULL,
    "idempotency_key" text NOT NULL,
    "plan" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "preflight" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "preflight_status" text DEFAULT 'pending' NOT NULL,
    "refusal_code" text,
    "refusal_dependency" text,
    "refusal_manual_path" text,
    "refusal_reason" text,
    "checkpoint" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "row_version" integer DEFAULT 1 NOT NULL,
    "created_by" text NOT NULL,
    "updated_by" text NOT NULL,
    "started_at" timestamptz,
    "finished_at" timestamptz,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    "updated_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "fleet_failover_executions_scope_key_check"
        CHECK ("scope_key" = "organization_id" || '|' || COALESCE("environment_id"::text, '')),
    CONSTRAINT "fleet_failover_executions_mode_check"
        CHECK ("mode" IN ('live', 'drill')),
    CONSTRAINT "fleet_failover_executions_status_check"
        CHECK ("status" IN ('pending', 'running', 'succeeded', 'partial', 'failed', 'rolled_back', 'rollback_failed', 'refused')),
    CONSTRAINT "fleet_failover_executions_preflight_status_check"
        CHECK ("preflight_status" IN ('pending', 'passed', 'refused')),
    CONSTRAINT "fleet_failover_executions_simulation_check"
        CHECK (("mode" = 'drill' AND "simulation" = true) OR ("mode" = 'live' AND "simulation" = false)),
    CONSTRAINT "fleet_failover_executions_regions_check"
        CHECK (char_length("from_region") >= 1 AND char_length("to_region") >= 1 AND "from_region" <> "to_region"),
    CONSTRAINT "fleet_failover_executions_row_version_check"
        CHECK ("row_version" >= 1),
    CONSTRAINT "fleet_failover_executions_idempotency_key_check"
        CHECK (char_length("idempotency_key") >= 1 AND char_length("idempotency_key") <= 200)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "fleet_failover_executions_active_scope_uidx"
    ON "fleet_failover_executions" ("scope_key") WHERE "status" IN ('pending', 'running');
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "fleet_failover_executions_org_idempotency_uidx"
    ON "fleet_failover_executions" ("organization_id", "idempotency_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fleet_failover_executions_org_created_idx"
    ON "fleet_failover_executions" ("organization_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fleet_failover_executions_org_env_status_idx"
    ON "fleet_failover_executions" ("organization_id", "environment_id", "status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "fleet_failover_execution_steps" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "execution_id" uuid NOT NULL,
    "step_key" text NOT NULL,
    "kind" text NOT NULL,
    "sequence" integer DEFAULT 0 NOT NULL,
    "status" text NOT NULL,
    "dependency" text,
    "idempotency_key" text NOT NULL,
    "attempts" integer DEFAULT 0 NOT NULL,
    "simulation" boolean DEFAULT false NOT NULL,
    "detail" text DEFAULT '' NOT NULL,
    "output" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "refusal_code" text,
    "refusal_dependency" text,
    "refusal_manual_path" text,
    "refusal_reason" text,
    "started_at" timestamptz,
    "finished_at" timestamptz,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    "updated_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "fleet_failover_execution_steps_kind_check"
        CHECK ("kind" IN ('preflight', 'execution', 'compensation')),
    CONSTRAINT "fleet_failover_execution_steps_status_check"
        CHECK ("status" IN ('pending', 'running', 'passed', 'failed', 'blocked', 'simulated', 'succeeded', 'skipped', 'compensated', 'compensation_failed')),
    CONSTRAINT "fleet_failover_execution_steps_sequence_check"
        CHECK ("sequence" >= 0),
    CONSTRAINT "fleet_failover_execution_steps_attempts_check"
        CHECK ("attempts" >= 0),
    CONSTRAINT "fleet_failover_execution_steps_idempotency_key_check"
        CHECK (char_length("idempotency_key") >= 1 AND char_length("idempotency_key") <= 400),
    CONSTRAINT "fleet_failover_execution_steps_detail_check"
        CHECK (char_length("detail") <= 4000),
    CONSTRAINT "fleet_failover_execution_steps_execution_id_fk"
        FOREIGN KEY ("execution_id") REFERENCES "fleet_failover_executions"("id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "fleet_failover_execution_steps_execution_step_uidx"
    ON "fleet_failover_execution_steps" ("execution_id", "step_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fleet_failover_execution_steps_execution_seq_idx"
    ON "fleet_failover_execution_steps" ("execution_id", "sequence");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "fleet_game_day_drills" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "environment_id" uuid,
    "project_id" uuid,
    "scenario" text NOT NULL,
    "simulation" boolean DEFAULT true NOT NULL,
    "from_region" text NOT NULL,
    "to_region" text NOT NULL,
    "status" text DEFAULT 'planned' NOT NULL,
    "checklist" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "notes" text DEFAULT '' NOT NULL,
    "results" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "idempotency_key" text NOT NULL,
    "created_by" text NOT NULL,
    "execution_id" uuid,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    "updated_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "fleet_game_day_drills_simulation_check"
        CHECK ("simulation" = true),
    CONSTRAINT "fleet_game_day_drills_status_check"
        CHECK ("status" IN ('planned', 'running', 'completed', 'blocked', 'failed')),
    CONSTRAINT "fleet_game_day_drills_regions_check"
        CHECK (char_length("from_region") >= 1 AND char_length("to_region") >= 1 AND "from_region" <> "to_region"),
    CONSTRAINT "fleet_game_day_drills_scenario_check"
        CHECK (char_length("scenario") >= 1 AND char_length("scenario") <= 500),
    CONSTRAINT "fleet_game_day_drills_notes_check"
        CHECK (char_length("notes") <= 4000),
    CONSTRAINT "fleet_game_day_drills_checklist_check"
        CHECK (jsonb_typeof("checklist") = 'array'),
    CONSTRAINT "fleet_game_day_drills_results_check"
        CHECK (jsonb_typeof("results") = 'object' AND pg_column_size("results") <= 32768),
    CONSTRAINT "fleet_game_day_drills_idempotency_key_check"
        CHECK (char_length("idempotency_key") >= 1 AND char_length("idempotency_key") <= 200),
    CONSTRAINT "fleet_game_day_drills_execution_id_fk"
        FOREIGN KEY ("execution_id") REFERENCES "fleet_failover_executions"("id") ON DELETE SET NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "fleet_game_day_drills_org_idempotency_uidx"
    ON "fleet_game_day_drills" ("organization_id", "idempotency_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fleet_game_day_drills_org_created_idx"
    ON "fleet_game_day_drills" ("organization_id", "created_at" DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "fleet_failover_idempotency_keys" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "operation" text NOT NULL,
    "idempotency_key" text NOT NULL,
    "request_hash" text NOT NULL,
    "execution_id" uuid,
    "drill_id" uuid,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "fleet_failover_idempotency_keys_operation_check"
        CHECK ("operation" IN ('create', 'start', 'resume', 'rollback', 'drill_create', 'drill_run')),
    CONSTRAINT "fleet_failover_idempotency_keys_key_check"
        CHECK (char_length("idempotency_key") >= 1 AND char_length("idempotency_key") <= 200),
    CONSTRAINT "fleet_failover_idempotency_keys_request_hash_check"
        CHECK ("request_hash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "fleet_failover_idempotency_keys_execution_id_fk"
        FOREIGN KEY ("execution_id") REFERENCES "fleet_failover_executions"("id") ON DELETE SET NULL,
    CONSTRAINT "fleet_failover_idempotency_keys_drill_id_fk"
        FOREIGN KEY ("drill_id") REFERENCES "fleet_game_day_drills"("id") ON DELETE SET NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "fleet_failover_idempotency_keys_org_operation_key_uidx"
    ON "fleet_failover_idempotency_keys" ("organization_id", "operation", "idempotency_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fleet_failover_idempotency_keys_org_created_idx"
    ON "fleet_failover_idempotency_keys" ("organization_id", "created_at" DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "fleet_failover_audit_events" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "execution_id" uuid,
    "drill_id" uuid,
    "actor_id" text NOT NULL,
    "action" text NOT NULL,
    "detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "fleet_failover_audit_events_actor_check"
        CHECK (char_length("actor_id") >= 1 AND char_length("actor_id") <= 200),
    CONSTRAINT "fleet_failover_audit_events_action_check"
        CHECK (char_length("action") >= 1 AND char_length("action") <= 120),
    CONSTRAINT "fleet_failover_audit_events_detail_check"
        CHECK (jsonb_typeof("detail") = 'object' AND pg_column_size("detail") <= 4096),
    CONSTRAINT "fleet_failover_audit_events_execution_id_fk"
        FOREIGN KEY ("execution_id") REFERENCES "fleet_failover_executions"("id") ON DELETE SET NULL,
    CONSTRAINT "fleet_failover_audit_events_drill_id_fk"
        FOREIGN KEY ("drill_id") REFERENCES "fleet_game_day_drills"("id") ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fleet_failover_audit_events_org_created_idx"
    ON "fleet_failover_audit_events" ("organization_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fleet_failover_audit_events_execution_created_idx"
    ON "fleet_failover_audit_events" ("execution_id", "created_at" DESC);
