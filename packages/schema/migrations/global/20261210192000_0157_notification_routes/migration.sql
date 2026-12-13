-- 0157_notification_routes.sql
-- C03: routing rules, their projection into `alert_rules`, acknowledgement
-- deadlines and per-route digest batches.
--
-- ── WHY A ROUTE IS A PROJECTION, NOT A SECOND DISPATCHER ──────────────────
-- Channels, adapters, incident dedupe, cooldowns and the delivery ledger already
-- exist, and `NotificationDispatcher` is the only thing allowed to send. A
-- route therefore stores WHAT the operator wants (scope, event types,
-- severities, channels) and the BFF writes ONE `alert_rules` row per event type
-- with `condition_kind = 'event'`, `routing = { channelIds, allChannels: false }`
-- and the route's severity floor/cooldown. The dispatcher evaluates that rule
-- exactly like a hand-written one, so there is one send path, one ledger and one
-- place that decides who is paged.
--
-- `notification_route_alert_rules` is the projection map: it names the rules the
-- route created, so an edit updates them, a re-save cannot create a second rule
-- for the same event type, and a delete removes ONLY those rules. A rule deleted
-- by hand nulls `alert_rule_id` instead of taking the route with it; the next
-- save recreates the missing projection.
--
-- ── WHY THE ACK DEADLINE IS ROUTE STATE ───────────────────────────────────
-- `notification_route_acks` is the operator-facing deadline ("acknowledge this
-- within N minutes"). It is not a second escalation engine: the existing on-call
-- worker in identity still owns the escalation steps and reads its own
-- `notification_incident_escalations` rows. An acknowledgement here also stops
-- the existing escalation for the same resource through the shared repository.
-- `state` is only pending/acknowledged/cancelled; OVERDUE IS COMPUTED on read
-- from `due_at`, because a stored boolean is stale the instant the clock passes
-- it. Cancelling is its own state so a recovery can close a deadline without
-- claiming a person acknowledged it.
--
-- ── WHY THE DIGEST KEY IS DETERMINISTIC ───────────────────────────────────
-- `delivery_event_id` is derived from `(route_id, event_id)`, not generated per
-- flush. The delivery ledger is unique per `(event_id, channel_id)`, so retrying
-- a partially delivered digest reuses the same event id and the dispatcher skips
-- the channels that already accepted it instead of sending a second copy.
--
-- ── IDEMPOTENCY ───────────────────────────────────────────────────────────
-- Every object is created conditionally, so a restored volume that still has the
-- DDL but lost the migration journal can re-run this safely. Referenced tables
-- (projects, services, environments, alert_rules, …) are created by earlier
-- migrations, so ordering is the timestamp prefix's job.

CREATE TABLE IF NOT EXISTS "notification_routes" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "name" text NOT NULL,
    "description" text,
    "enabled" boolean DEFAULT true NOT NULL,
    "scope" text NOT NULL,
    "project_id" uuid,
    "service_id" uuid,
    "environment_id" uuid,
    "event_types" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "severities" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "channel_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "cooldown_seconds" integer DEFAULT 900 NOT NULL,
    "escalation_policy_id" uuid,
    "acknowledge_within_minutes" integer DEFAULT 0 NOT NULL,
    "digest_window_minutes" integer DEFAULT 0 NOT NULL,
    "created_by" text,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL,
    CONSTRAINT "notification_routes_scope_check"
        CHECK ("scope" IN ('platform', 'project', 'service', 'environment')),
    -- A route is EITHER platform-wide OR tied to exactly one target. Letting a
    -- project route keep a service id would make the matcher and the projected
    -- alert_rules row disagree about what the route covers. An environment is
    -- also the optional narrowing on a project/service route (mirroring
    -- `alert_rules.environment_id`), but a platform route names no target at all.
    CONSTRAINT "notification_routes_target_check"
        CHECK (
            ("scope" = 'platform'
                AND "project_id" IS NULL
                AND "service_id" IS NULL
                AND "environment_id" IS NULL)
            OR ("scope" = 'project'
                AND "project_id" IS NOT NULL
                AND "service_id" IS NULL)
            OR ("scope" = 'service'
                AND "service_id" IS NOT NULL
                AND "project_id" IS NULL)
            OR ("scope" = 'environment'
                AND "environment_id" IS NOT NULL
                AND "project_id" IS NULL
                AND "service_id" IS NULL)
        ),
    -- The three list columns are JSON arrays; a scalar there would make the
    -- matcher read a string as a list and silently match nothing.
    CONSTRAINT "notification_routes_event_types_array_check"
        CHECK (jsonb_typeof("event_types") = 'array'),
    CONSTRAINT "notification_routes_severities_array_check"
        CHECK (jsonb_typeof("severities") = 'array'),
    CONSTRAINT "notification_routes_channel_ids_array_check"
        CHECK (jsonb_typeof("channel_ids") = 'array'),
    -- The severity vocabulary is the schema's: an unknown level could never be
    -- matched by the dispatcher, so it must not be storable.
    CONSTRAINT "notification_routes_severities_values_check"
        CHECK (
            "severities" <@ '["critical", "warning", "info", "resolved"]'::jsonb
        ),
    CONSTRAINT "notification_routes_cooldown_check"
        CHECK ("cooldown_seconds" >= 0),
    CONSTRAINT "notification_routes_ack_deadline_check"
        CHECK ("acknowledge_within_minutes" >= 0),
    CONSTRAINT "notification_routes_digest_window_check"
        CHECK ("digest_window_minutes" >= 0),
    CONSTRAINT "notification_routes_project_id_projects_id_fk"
        FOREIGN KEY ("project_id") REFERENCES "projects"("id")
        ON DELETE cascade,
    CONSTRAINT "notification_routes_service_id_services_id_fk"
        FOREIGN KEY ("service_id") REFERENCES "services"("id")
        ON DELETE cascade,
    CONSTRAINT "notification_routes_environment_id_environments_id_fk"
        FOREIGN KEY ("environment_id") REFERENCES "environments"("id")
        ON DELETE cascade,
    CONSTRAINT "notification_routes_escalation_policy_id_notification_escalation_policies_id_fk"
        FOREIGN KEY ("escalation_policy_id")
        REFERENCES "notification_escalation_policies"("id") ON DELETE set null
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "notification_routes_enabled_idx"
    ON "notification_routes" ("enabled");
--> statement-breakpoint

-- The consumer's candidate lookup filters on scope first; the target ids are the
-- second key so a project/service route does not scan every route.
CREATE INDEX IF NOT EXISTS "notification_routes_scope_idx"
    ON "notification_routes" ("scope", "project_id", "service_id");
--> statement-breakpoint

-- A deleted policy must find the routes that named it without a table scan.
CREATE INDEX IF NOT EXISTS "notification_routes_escalation_idx"
    ON "notification_routes" ("escalation_policy_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "notification_route_alert_rules" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "route_id" uuid NOT NULL,
    "event_type" text NOT NULL,
    "alert_rule_id" uuid,
    "created_at" timestamp DEFAULT now() NOT NULL,
    CONSTRAINT "notification_route_alert_rules_route_id_notification_routes_id_fk"
        FOREIGN KEY ("route_id") REFERENCES "notification_routes"("id")
        ON DELETE cascade,
    -- `set null`: a rule deleted by hand leaves the route intact and the next
    -- save recreates the projection.
    CONSTRAINT "notification_route_alert_rules_alert_rule_id_alert_rules_id_fk"
        FOREIGN KEY ("alert_rule_id") REFERENCES "alert_rules"("id")
        ON DELETE set null
);
--> statement-breakpoint

-- One projected rule per (route, event type): re-saving a route updates that
-- row instead of appending a second rule for the same event.
CREATE UNIQUE INDEX IF NOT EXISTS "notification_route_alert_rules_route_event_key"
    ON "notification_route_alert_rules" ("route_id", "event_type");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "notification_route_alert_rules_rule_idx"
    ON "notification_route_alert_rules" ("alert_rule_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "notification_route_acks" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "route_id" uuid NOT NULL,
    "event_id" uuid NOT NULL,
    "resource_key" text NOT NULL,
    "escalation_policy_id" uuid,
    "due_at" timestamp with time zone NOT NULL,
    "acknowledged_at" timestamp with time zone,
    "acknowledged_by" text,
    "state" text DEFAULT 'pending' NOT NULL,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL,
    CONSTRAINT "notification_route_acks_state_check"
        CHECK ("state" IN ('pending', 'acknowledged', 'cancelled')),
    CONSTRAINT "notification_route_acks_route_id_notification_routes_id_fk"
        FOREIGN KEY ("route_id") REFERENCES "notification_routes"("id")
        ON DELETE cascade,
    CONSTRAINT "notification_route_acks_escalation_policy_id_notification_escalation_policies_id_fk"
        FOREIGN KEY ("escalation_policy_id")
        REFERENCES "notification_escalation_policies"("id") ON DELETE set null
);
--> statement-breakpoint

-- A retried outbox envelope cannot create a second deadline for one event.
CREATE UNIQUE INDEX IF NOT EXISTS "notification_route_acks_route_event_key"
    ON "notification_route_acks" ("route_id", "event_id");
--> statement-breakpoint

-- The "what is late" read: pending first, nearest deadline first.
CREATE INDEX IF NOT EXISTS "notification_route_acks_state_due_idx"
    ON "notification_route_acks" ("state", "due_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "notification_route_acks_route_idx"
    ON "notification_route_acks" ("route_id");
--> statement-breakpoint

-- A recovery cancels every open deadline for its resource.
CREATE INDEX IF NOT EXISTS "notification_route_acks_resource_idx"
    ON "notification_route_acks" ("resource_key");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "notification_route_digests" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "route_id" uuid NOT NULL,
    "event_id" uuid NOT NULL,
    "delivery_event_id" uuid NOT NULL,
    "event_type" text NOT NULL,
    "severity" text NOT NULL,
    "title" text NOT NULL,
    "body" text NOT NULL,
    "resource_key" text NOT NULL,
    "project_id" uuid,
    "link" text,
    "channel_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "occurred_at" timestamp with time zone NOT NULL,
    "due_at" timestamp with time zone NOT NULL,
    "status" text DEFAULT 'pending' NOT NULL,
    "attempts" integer DEFAULT 0 NOT NULL,
    "last_error" text,
    "delivered_at" timestamp with time zone,
    "created_at" timestamp DEFAULT now() NOT NULL,
    CONSTRAINT "notification_route_digests_status_check"
        CHECK ("status" IN ('pending', 'flushed', 'failed', 'not_configured', 'suppressed')),
    CONSTRAINT "notification_route_digests_severity_check"
        CHECK ("severity" IN ('critical', 'warning', 'info', 'resolved')),
    CONSTRAINT "notification_route_digests_channel_ids_array_check"
        CHECK (jsonb_typeof("channel_ids") = 'array'),
    CONSTRAINT "notification_route_digests_attempts_check"
        CHECK ("attempts" >= 0),
    CONSTRAINT "notification_route_digests_route_id_notification_routes_id_fk"
        FOREIGN KEY ("route_id") REFERENCES "notification_routes"("id")
        ON DELETE cascade
);
--> statement-breakpoint

-- A retried outbox envelope cannot queue the same event twice; this is the same
-- guarantee as the personal digest queue's `(user_id, event_id)`.
CREATE UNIQUE INDEX IF NOT EXISTS "notification_route_digests_route_event_key"
    ON "notification_route_digests" ("route_id", "event_id");
--> statement-breakpoint

-- The explicit flush reads only due, unflushed rows.
CREATE INDEX IF NOT EXISTS "notification_route_digests_status_due_idx"
    ON "notification_route_digests" ("status", "due_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "notification_route_digests_route_idx"
    ON "notification_route_digests" ("route_id");
