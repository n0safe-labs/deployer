-- 0189_service_environment_capabilities.sql
-- D04 (S046-S054, S165): per-service, per-environment capability flags.
--
-- ── DEFAULT-DENY ───────────────────────────────────────────────────────────
-- Every boolean defaults to false and absence of a row means deny: the
-- development environment is NEVER implicit (S054/S165). This migration
-- creates the table only — no row is seeded and nothing enables development.
-- Production rows, when they exist, are seeded by the application.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Every object is created conditionally (0178 style), so a restored volume
-- that still has the DDL but lost the migration journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "service_environment_capabilities" (
    "id" text PRIMARY KEY NOT NULL,
    "service_id" text NOT NULL,
    "environment" text NOT NULL,
    "kind" text NOT NULL,
    "enabled" boolean DEFAULT false NOT NULL,
    "allow_deployment" boolean DEFAULT false NOT NULL,
    "allow_preview" boolean DEFAULT false NOT NULL,
    "allow_dev_session" boolean DEFAULT false NOT NULL,
    "enabled_by" text,
    "enabled_at" timestamp with time zone,
    "updated_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "service_environment_capabilities_kind_check"
        CHECK ("kind" IN ('production', 'preview', 'development', 'custom'))
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "service_environment_capabilities_service_environment_uq"
    ON "service_environment_capabilities" ("service_id", "environment");
