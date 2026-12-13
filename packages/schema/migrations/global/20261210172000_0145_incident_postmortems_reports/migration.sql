-- 0145_incident_postmortems_reports.sql
-- B09: incident postmortems with action items, and generated SLO/incident reports.
--
-- ── WHY THE BFF OWNS THESE TABLES ───────────────────────────────────────────
-- The incident ledger (`notification_incidents`) stays identity's row set, and the
-- SLO evidence stays in the health/probe and deployment tables. These tables are
-- the CONSOLE's document and rendered report: the BFF is the only writer, exactly
-- as it owns `access_review_*` (0138).
--
-- ── WHY `incident_id` IS TEXT AND NOT A FOREIGN KEY ────────────────────────
-- An incident is a generation folded from one row per channel, named
-- `<resourceKey>@<openedAt ms>` by the read model. No single ledger row exists to
-- point at. The public id is stored (UNIQUE: one document per incident) together
-- with its resource key for indexing.
--
-- ── WHY `row_version` ──────────────────────────────────────────────────────
-- Two open tabs must not silently overwrite each other. Every update names the
-- version it read and increments it; a stale write is refused by the service.
--
-- ── WHY A FAILED REPORT IS A ROW ───────────────────────────────────────────
-- "The SLO source did not answer" is a fact the operator must see. The generator
-- stores `status = 'failed'` with the reason and no content; it never stores an
-- empty body as a successful report, and never reuses an earlier generation.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Every object is created conditionally, so a restored volume that still has the
-- DDL but lost the migration journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "incident_postmortems" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "incident_id" text NOT NULL,
    "resource_key" text NOT NULL,
    "organization_id" text,
    "status" text DEFAULT 'draft' NOT NULL,
    "title" text,
    "summary" text,
    "root_cause" text,
    "impact" text,
    "detection" text,
    "contributing_factors" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "lessons" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "timeline" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "created_by" text,
    "updated_by" text,
    "approved_by" text,
    "approved_at" timestamp with time zone,
    "published_at" timestamp with time zone,
    "row_version" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "incident_postmortems_status_check"
        CHECK ("status" IN ('draft', 'in_review', 'approved', 'published'))
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "incident_postmortems_incident_uidx"
    ON "incident_postmortems" ("incident_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "incident_postmortems_resource_created_idx"
    ON "incident_postmortems" ("resource_key", "created_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "incident_postmortems_status_idx"
    ON "incident_postmortems" ("status");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "incident_postmortem_actions" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "postmortem_id" uuid NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    "title" text NOT NULL,
    "description" text,
    "owner_user_id" text,
    "owner_label" text,
    "priority" text DEFAULT 'medium' NOT NULL,
    "status" text DEFAULT 'open' NOT NULL,
    "due_at" timestamp with time zone,
    "completed_at" timestamp with time zone,
    "created_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "incident_postmortem_actions_postmortem_id_incident_postmortems_id_fk"
        FOREIGN KEY ("postmortem_id") REFERENCES "incident_postmortems"("id")
        ON DELETE CASCADE,
    CONSTRAINT "incident_postmortem_actions_priority_check"
        CHECK ("priority" IN ('low', 'medium', 'high', 'urgent')),
    CONSTRAINT "incident_postmortem_actions_status_check"
        CHECK ("status" IN ('open', 'in_progress', 'done', 'cancelled'))
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "incident_postmortem_actions_postmortem_idx"
    ON "incident_postmortem_actions" ("postmortem_id", "position");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "incident_postmortem_actions_status_owner_idx"
    ON "incident_postmortem_actions" ("status", "owner_user_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "operational_reports" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "kind" text NOT NULL,
    "format" text NOT NULL,
    "status" text DEFAULT 'completed' NOT NULL,
    "title" text NOT NULL,
    "period_start" timestamp with time zone NOT NULL,
    "period_end" timestamp with time zone NOT NULL,
    "content" text,
    "size_bytes" integer,
    "generated_by" text,
    "error" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "operational_reports_kind_check"
        CHECK ("kind" IN ('slo', 'incident')),
    CONSTRAINT "operational_reports_format_check"
        CHECK ("format" IN ('json', 'csv')),
    CONSTRAINT "operational_reports_status_check"
        CHECK ("status" IN ('completed', 'failed'))
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "operational_reports_kind_created_idx"
    ON "operational_reports" ("kind", "created_at");
