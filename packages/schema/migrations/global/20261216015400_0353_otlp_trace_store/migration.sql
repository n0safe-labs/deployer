-- 0353_otlp_trace_store.sql
-- H08 feature 1: persisted native OTLP trace store and ingest audit trail.
--
-- Spans carry tenant context derived from the verified workload assertion at
-- ingest time (organization, project, service, deployment, environment) plus
-- the OTLP resource/scope/span payload. The unique index dedupes a replayed
-- trace/span pair inside one tenant; indexes cover trace detail, recent trace
-- lists, service/status filtering and attribute containment. The audit table
-- records attempts and auth refusals without storing assertion tokens or
-- headers.
--
-- IDEMPOTENCY: all DDL is IF NOT EXISTS so a restored volume that kept the
-- schema can re-run the migration safely.

CREATE TABLE IF NOT EXISTS "otlp_trace_spans" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" text NOT NULL,
    "service_id" text NOT NULL,
    "deployment_id" text NOT NULL,
    "environment" text NOT NULL,
    "service_name" text NOT NULL,
    "resource_attributes" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "scope_name" text,
    "scope_version" text,
    "trace_id" text NOT NULL,
    "span_id" text NOT NULL,
    "parent_span_id" text,
    "name" text NOT NULL,
    "kind" text DEFAULT 'unknown' NOT NULL,
    "started_at" timestamp with time zone NOT NULL,
    "ended_at" timestamp with time zone NOT NULL,
    "status" text DEFAULT 'unset' NOT NULL,
    "attributes" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "events" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "links" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "ingested_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "otlp_trace_spans_trace_id_check" CHECK ("trace_id" ~ '^[0-9a-f]{32}$'),
    CONSTRAINT "otlp_trace_spans_span_id_check" CHECK ("span_id" ~ '^[0-9a-f]{16}$'),
    CONSTRAINT "otlp_trace_spans_parent_span_id_check" CHECK ("parent_span_id" IS NULL OR "parent_span_id" ~ '^[0-9a-f]{16}$'),
    CONSTRAINT "otlp_trace_spans_kind_check" CHECK ("kind" IN ('internal', 'server', 'client', 'producer', 'consumer', 'unknown')),
    CONSTRAINT "otlp_trace_spans_status_check" CHECK ("status" IN ('ok', 'error', 'unset')),
    CONSTRAINT "otlp_trace_spans_time_window_check" CHECK ("ended_at" >= "started_at"),
    CONSTRAINT "otlp_trace_spans_resource_attributes_object_check" CHECK (jsonb_typeof("resource_attributes") = 'object'),
    CONSTRAINT "otlp_trace_spans_attributes_object_check" CHECK (jsonb_typeof("attributes") = 'object'),
    CONSTRAINT "otlp_trace_spans_events_array_check" CHECK (jsonb_typeof("events") = 'array'),
    CONSTRAINT "otlp_trace_spans_links_array_check" CHECK (jsonb_typeof("links") = 'array')
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "otlp_trace_spans_org_trace_span_uidx"
    ON "otlp_trace_spans" ("organization_id", "trace_id", "span_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "otlp_trace_spans_org_trace_started_idx"
    ON "otlp_trace_spans" ("organization_id", "trace_id", "started_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "otlp_trace_spans_org_started_idx"
    ON "otlp_trace_spans" ("organization_id", "started_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "otlp_trace_spans_org_service_started_idx"
    ON "otlp_trace_spans" ("organization_id", "service_name", "started_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "otlp_trace_spans_org_service_id_started_idx"
    ON "otlp_trace_spans" ("organization_id", "service_id", "started_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "otlp_trace_spans_org_status_started_idx"
    ON "otlp_trace_spans" ("organization_id", "status", "started_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "otlp_trace_spans_attributes_gin_idx"
    ON "otlp_trace_spans" USING gin ("attributes");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "otlp_trace_spans_resource_attributes_gin_idx"
    ON "otlp_trace_spans" USING gin ("resource_attributes");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "otlp_trace_ingest_audits" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text,
    "project_id" text,
    "service_id" text,
    "deployment_id" text,
    "outcome" text NOT NULL,
    "reason" text,
    "span_count" integer DEFAULT 0 NOT NULL,
    "rejected_span_count" integer DEFAULT 0 NOT NULL,
    "received_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "otlp_trace_ingest_audits_outcome_check" CHECK ("outcome" IN ('accepted', 'partial', 'rejected', 'auth_refused', 'unavailable')),
    CONSTRAINT "otlp_trace_ingest_audits_span_count_check" CHECK ("span_count" >= 0),
    CONSTRAINT "otlp_trace_ingest_audits_rejected_span_count_check" CHECK ("rejected_span_count" >= 0),
    CONSTRAINT "otlp_trace_ingest_audits_reason_check" CHECK ("reason" IS NULL OR length(btrim("reason")) > 0)
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "otlp_trace_ingest_audits_org_received_idx"
    ON "otlp_trace_ingest_audits" ("organization_id", "received_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "otlp_trace_ingest_audits_received_idx"
    ON "otlp_trace_ingest_audits" ("received_at");
