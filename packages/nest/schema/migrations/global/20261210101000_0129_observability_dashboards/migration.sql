-- 0129_observability_dashboards.sql
-- Platform infrastructure: a saved observability view and the queries it holds.
--
-- These are PLATFORM rows, not tenant rows: no `organization_id`. A dashboard is
-- shared platform tooling, not a customer's data; `created_by` is a Better Auth
-- user id kept as a label, not as a foreign key.
--
-- A dashboard is a SAVED VIEW: a name, a default window (`time_range_seconds`)
-- and a default resolution (`step_seconds`). The panels are the SAVED QUERIES
-- (metric, optional service, aggregation); `kind` and `options` only decide how
-- the answer is drawn. A panel's `step_seconds` is NULL to mean "use the
-- dashboard's step": changing the dashboard's resolution moves every panel that
-- did not pin its own, without rewriting the panels.
--
-- At most one dashboard is the default. The partial unique index enforces it,
-- exactly like the single default escalation policy: the index covers only rows
-- where `is_default = true`, so any number of non-default dashboards is fine.
--
-- A panel's `service_id` carries NO foreign key on purpose. A deleted service
-- must not delete the operator's saved view; the panel renders "service gone"
-- until it is repointed.

CREATE TABLE IF NOT EXISTS "observability_dashboards" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "name" text NOT NULL,
    "description" text,
    "time_range_seconds" integer DEFAULT 3600 NOT NULL,
    "step_seconds" integer DEFAULT 60 NOT NULL,
    "is_default" boolean DEFAULT false NOT NULL,
    "created_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "observability_dashboards_time_range_seconds_check"
        CHECK ("time_range_seconds" > 0),
    CONSTRAINT "observability_dashboards_step_seconds_check"
        CHECK ("step_seconds" > 0)
);
--> statement-breakpoint

-- One default view at most: the unique index only covers the true rows.
CREATE UNIQUE INDEX IF NOT EXISTS "observability_dashboards_default_key"
    ON "observability_dashboards" ("is_default")
    WHERE "is_default" = true;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "observability_dashboard_panels" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "dashboard_id" uuid NOT NULL,
    "title" text NOT NULL,
    "kind" text NOT NULL,
    "metric" text NOT NULL,
    "service_id" uuid,
    "aggregation" text DEFAULT 'avg' NOT NULL,
    "step_seconds" integer,
    "position" integer DEFAULT 0 NOT NULL,
    "options" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "observability_dashboard_panels_kind_check"
        CHECK ("kind" IN ('line', 'stat', 'table')),
    CONSTRAINT "observability_dashboard_panels_aggregation_check"
        CHECK ("aggregation" IN ('avg', 'min', 'max', 'sum')),
    CONSTRAINT "observability_dashboard_panels_step_seconds_check"
        CHECK ("step_seconds" > 0),
    CONSTRAINT "observability_dashboard_panels_dashboard_id_observability_dashboards_id_fk"
        FOREIGN KEY ("dashboard_id") REFERENCES "observability_dashboards"("id")
        ON DELETE cascade
);
--> statement-breakpoint

-- The dashboard read: its panels, already in display order.
CREATE INDEX IF NOT EXISTS "observability_dashboard_panels_dashboard_position_idx"
    ON "observability_dashboard_panels" ("dashboard_id", "position");
