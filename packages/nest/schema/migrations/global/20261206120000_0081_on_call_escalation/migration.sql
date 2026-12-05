-- 0081_on_call_escalation.sql
-- On-call schedules, overrides and notification escalation policies.
--
-- ── WHY THE ROTATION IS A MEMBER LIST ─────────────────────────────────────
-- `on_call_schedule_members.position` is the week order. The answer for an instant
-- is resolved from the anchor date, the handoff weekday/time and the member list;
-- no week rows are materialized, so editing the rotation never rewrites history.
--
-- ── WHY OVERRIDES ARE SEPARATE ────────────────────────────────────────────
-- A swap is a half-open interval ([starts_at, ends_at)), not a schedule edit. The
-- most recently started active override wins; it disappears on its own.
--
-- ── WHY ESCALATION STATE IS A TABLE ───────────────────────────────────────
-- `notification_incidents` is one row per (channel, resource). An escalation is
-- per campaign, so it anchors to the oldest open row for the resource and keeps
-- its own snapshot. The partial unique indexes below are the dedupe: one
-- escalation per anchor incident and at most one event per (escalation, step,
-- cycle). A second worker loses the insert and sends nothing.
--
-- All new instants are `timestamp with time zone`: a handoff or retry interval
-- that silently changes meaning with the database session's zone is not a
-- schedule. The rotation anchor and handoff time are LOCAL values in the
-- schedule's IANA zone, evaluated by the worker.

CREATE TABLE IF NOT EXISTS "on_call_schedules" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "name" text NOT NULL,
    "timezone" text NOT NULL,
    "enabled" boolean NOT NULL DEFAULT true,
    "rotation_anchor" date NOT NULL,
    "handoff_weekday" integer NOT NULL DEFAULT 1,
    "handoff_time" text NOT NULL DEFAULT '09:00',
    "created_at" timestamp NOT NULL DEFAULT now(),
    "updated_at" timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "on_call_schedules_enabled_idx"
    ON "on_call_schedules" ("enabled");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "on_call_schedule_members" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "schedule_id" uuid NOT NULL REFERENCES "on_call_schedules"("id") ON DELETE CASCADE,
    "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
    "position" integer NOT NULL,
    "created_at" timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "on_call_schedule_members_position_key"
    ON "on_call_schedule_members" ("schedule_id", "position");
CREATE UNIQUE INDEX IF NOT EXISTS "on_call_schedule_members_user_key"
    ON "on_call_schedule_members" ("schedule_id", "user_id");
CREATE INDEX IF NOT EXISTS "on_call_schedule_members_user_idx"
    ON "on_call_schedule_members" ("user_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "on_call_overrides" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "schedule_id" uuid NOT NULL REFERENCES "on_call_schedules"("id") ON DELETE CASCADE,
    "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
    "starts_at" timestamp with time zone NOT NULL,
    "ends_at" timestamp with time zone NOT NULL,
    "reason" text,
    "created_by" text,
    "created_at" timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "on_call_overrides_schedule_starts_idx"
    ON "on_call_overrides" ("schedule_id", "starts_at");
CREATE INDEX IF NOT EXISTS "on_call_overrides_user_idx"
    ON "on_call_overrides" ("user_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "notification_escalation_policies" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "name" text NOT NULL,
    "description" text,
    "enabled" boolean NOT NULL DEFAULT true,
    "is_default" boolean NOT NULL DEFAULT false,
    "schedule_id" uuid REFERENCES "on_call_schedules"("id") ON DELETE SET NULL,
    "repeat_count" integer NOT NULL DEFAULT 0,
    "repeat_after_minutes" integer NOT NULL DEFAULT 0,
    "created_at" timestamp NOT NULL DEFAULT now(),
    "updated_at" timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "notification_escalation_policies_enabled_idx"
    ON "notification_escalation_policies" ("enabled");
-- At most one default policy: the unique index is on the boolean value and only
-- covers rows where it is true.
CREATE UNIQUE INDEX IF NOT EXISTS "notification_escalation_policies_default_key"
    ON "notification_escalation_policies" ("is_default")
    WHERE "is_default" = true;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "notification_escalation_steps" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "policy_id" uuid NOT NULL REFERENCES "notification_escalation_policies"("id") ON DELETE CASCADE,
    "position" integer NOT NULL,
    -- Absolute minutes from the cycle start, not from the previous step.
    "after_minutes" integer NOT NULL,
    -- Soft references: a deleted channel/user is a recorded failure, not a cascade.
    "channel_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
    -- Empty means "page the schedule's current member".
    "user_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
    "created_at" timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "notification_escalation_steps_position_key"
    ON "notification_escalation_steps" ("policy_id", "position");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "notification_incident_escalations" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "notification_incident_id" uuid NOT NULL REFERENCES "notification_incidents"("id") ON DELETE CASCADE,
    "resource_key" text NOT NULL,
    "event_type" text NOT NULL,
    "policy_id" uuid REFERENCES "notification_escalation_policies"("id") ON DELETE SET NULL,
    "schedule_id" uuid REFERENCES "on_call_schedules"("id") ON DELETE SET NULL,
    "status" text NOT NULL DEFAULT 'active',
    "cycle" integer NOT NULL DEFAULT 0,
    "cycle_started_at" timestamp with time zone NOT NULL DEFAULT now(),
    "next_due_at" timestamp with time zone,
    "last_dispatched_at" timestamp with time zone,
    "acknowledged_at" timestamp with time zone,
    "acknowledged_by" text,
    "resolved_at" timestamp with time zone,
    "stopped_at" timestamp with time zone,
    "stop_reason" text,
    "created_at" timestamp NOT NULL DEFAULT now(),
    "updated_at" timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "notification_incident_escalations_incident_key"
    ON "notification_incident_escalations" ("notification_incident_id");
CREATE INDEX IF NOT EXISTS "notification_incident_escalations_status_idx"
    ON "notification_incident_escalations" ("status");
CREATE INDEX IF NOT EXISTS "notification_incident_escalations_resource_idx"
    ON "notification_incident_escalations" ("resource_key");
CREATE INDEX IF NOT EXISTS "notification_incident_escalations_created_idx"
    ON "notification_incident_escalations" ("created_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "notification_escalation_events" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "escalation_id" uuid NOT NULL REFERENCES "notification_incident_escalations"("id") ON DELETE CASCADE,
    "step_id" uuid REFERENCES "notification_escalation_steps"("id") ON DELETE SET NULL,
    "step_position" integer NOT NULL,
    "cycle" integer NOT NULL,
    "status" text NOT NULL,
    "scheduled_for" timestamp with time zone NOT NULL,
    "attempted_at" timestamp with time zone,
    -- The targets as the step named them (and the on-call user it resolved),
    -- so a renamed or deleted channel does not rewrite the ledger.
    "channel_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
    "user_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
    "error" text,
    "created_at" timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "notification_escalation_events_step_key"
    ON "notification_escalation_events" ("escalation_id", "step_id", "cycle");
CREATE INDEX IF NOT EXISTS "notification_escalation_events_escalation_idx"
    ON "notification_escalation_events" ("escalation_id", "created_at");
CREATE INDEX IF NOT EXISTS "notification_escalation_events_created_idx"
    ON "notification_escalation_events" ("created_at");
