-- 0091_status_checks.sql
-- FEAT-130: synthetic uptime and certificate checks behind the public status page.
--
-- `status_check_configs` is the operator's switch, one row per service. A missing row
-- means "off": the checker only probes services an operator enabled.
--
-- `status_check_samples` is the append-only probe history the uptime windows read.
-- The retention sweep deletes rows older than 30 days; the certificate is stored as the
-- facts read from the peer (`issuer`, `cert_expires_at`), never as a frozen verdict, so
-- the 14-day warning is computed at read time even between probes.

CREATE TABLE IF NOT EXISTS "status_check_configs" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "service_id" uuid NOT NULL REFERENCES "services"("id") ON DELETE CASCADE,
    "enabled" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "status_check_configs_service_uniq"
    ON "status_check_configs" ("service_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "status_check_samples" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "service_id" uuid NOT NULL REFERENCES "services"("id") ON DELETE CASCADE,
    "observed_at" timestamp with time zone NOT NULL,
    "outcome" text NOT NULL,
    "latency_ms" integer NOT NULL,
    "status_code" integer,
    "error" text,
    "cert_issuer" text,
    "cert_expires_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "status_check_samples_outcome_check"
        CHECK ("outcome" IN ('up', 'down')),
    CONSTRAINT "status_check_samples_latency_check"
        CHECK ("latency_ms" >= 0)
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "status_check_samples_service_time_idx"
    ON "status_check_samples" ("service_id", "observed_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "status_check_samples_observed_idx"
    ON "status_check_samples" ("observed_at");
