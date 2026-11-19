-- Baseline of the health service's OWN database (database-per-service).
--
-- The three tables health owns, in their current shape. They were created by global migration 0005 and have not changed since;
-- the cross-service foreign keys to `services` are gone (global migration 0062), so `service_id` is a plain uuid here.
-- A spec (`service-migrations.spec.ts`) checks this file against `src/service/health`, so the two cannot drift apart silently.
CREATE TABLE "health_check_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"cron_expression" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"batch_size" integer DEFAULT 10 NOT NULL,
	"timeout" integer DEFAULT 300 NOT NULL,
	"last_run" timestamp with time zone,
	"next_run" timestamp with time zone,
	"run_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "health_check_jobs_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "health_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"service_id" uuid NOT NULL,
	"status" text NOT NULL,
	"message" text NOT NULL,
	"details" jsonb,
	"response_time" integer,
	"check_type" text NOT NULL,
	"check_config" jsonb NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "service_health_configs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"service_id" uuid NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"check_type" text DEFAULT 'http' NOT NULL,
	"interval" integer DEFAULT 60 NOT NULL,
	"timeout" integer DEFAULT 30 NOT NULL,
	"retries" integer DEFAULT 3 NOT NULL,
	"start_period" integer DEFAULT 60 NOT NULL,
	"config" jsonb NOT NULL,
	"alert_on_failure" boolean DEFAULT true NOT NULL,
	"alert_webhook_url" text,
	"alert_email" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "service_health_configs_service_id_unique" UNIQUE("service_id")
);
--> statement-breakpoint
CREATE INDEX "health_checks_service_id_idx" ON "health_checks" USING btree ("service_id");
--> statement-breakpoint
CREATE INDEX "health_checks_checked_at_idx" ON "health_checks" USING btree ("checked_at");
--> statement-breakpoint
CREATE INDEX "health_checks_status_idx" ON "health_checks" USING btree ("status");
--> statement-breakpoint
CREATE INDEX "service_health_configs_service_id_idx" ON "service_health_configs" USING btree ("service_id");
