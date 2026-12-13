-- 0107_log_store_reports.sql
-- B7: persisted container logs, bounded access-log captures, scheduled report delivery.
--
-- `runtime_logs` is a rolling per-replica log store (the collector prunes 7 days and a hard row cap).
-- `request_captures` holds the optional, already-redacted request/response headers and bodies for one
-- access-log event. `analytics_report_deliveries` is the idempotent ledger of scheduled reports; the
-- unique (config_id, period_start) index makes a worker restart or a second replica a no-op.

CREATE TABLE "runtime_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"fingerprint" text NOT NULL,
	"container_id" text NOT NULL,
	"container_name" text NOT NULL,
	"service_id" uuid,
	"project_id" uuid,
	"deployment_id" uuid,
	"environment" text,
	"stream" text NOT NULL,
	"level" text NOT NULL,
	"message" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX "runtime_logs_fingerprint_uniq" ON "runtime_logs" ("fingerprint");--> statement-breakpoint
CREATE INDEX "runtime_logs_service_occurred_idx" ON "runtime_logs" ("service_id","occurred_at");--> statement-breakpoint
CREATE INDEX "runtime_logs_deployment_occurred_idx" ON "runtime_logs" ("deployment_id","occurred_at");--> statement-breakpoint
CREATE INDEX "runtime_logs_container_occurred_idx" ON "runtime_logs" ("container_id","occurred_at");--> statement-breakpoint
CREATE INDEX "runtime_logs_occurred_idx" ON "runtime_logs" ("occurred_at");--> statement-breakpoint

CREATE TABLE "request_captures" (
	"event_id" uuid PRIMARY KEY NOT NULL,
	"request_headers" jsonb,
	"response_headers" jsonb,
	"request_body" text,
	"response_body" text,
	"truncated" boolean DEFAULT false NOT NULL,
	"captured_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX "request_captures_captured_idx" ON "request_captures" ("captured_at");--> statement-breakpoint
ALTER TABLE "request_captures" ADD CONSTRAINT "request_captures_event_id_request_events_id_fkey" FOREIGN KEY ("event_id") REFERENCES "request_events"("id") ON DELETE CASCADE;--> statement-breakpoint

CREATE TYPE "report_delivery_status" AS ENUM ('claimed', 'delivered', 'failed');--> statement-breakpoint
CREATE TABLE "analytics_report_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"config_id" uuid NOT NULL,
	"report_id" uuid,
	"status" "report_delivery_status" NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"recipients" jsonb NOT NULL,
	"format" text NOT NULL,
	"size_bytes" integer DEFAULT 0 NOT NULL,
	"attempts" integer DEFAULT 1 NOT NULL,
	"error_message" text,
	"delivered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX "analytics_report_deliveries_config_period_uniq" ON "analytics_report_deliveries" ("config_id","period_start");--> statement-breakpoint
CREATE INDEX "analytics_report_deliveries_config_created_idx" ON "analytics_report_deliveries" ("config_id","created_at");--> statement-breakpoint
CREATE INDEX "analytics_report_deliveries_status_idx" ON "analytics_report_deliveries" ("status");--> statement-breakpoint
ALTER TABLE "analytics_report_deliveries" ADD CONSTRAINT "analytics_report_deliveries_config_id_analytics_report_configs_id_fkey" FOREIGN KEY ("config_id") REFERENCES "analytics_report_configs"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "analytics_report_deliveries" ADD CONSTRAINT "analytics_report_deliveries_report_id_analytics_reports_id_fkey" FOREIGN KEY ("report_id") REFERENCES "analytics_reports"("id") ON DELETE SET NULL;--> statement-breakpoint

ALTER TABLE "analytics_report_configs" ADD COLUMN "format" "analytics_report_format" NOT NULL DEFAULT 'csv';--> statement-breakpoint
ALTER TABLE "analytics_reports" ADD COLUMN "config_id" uuid;--> statement-breakpoint
CREATE INDEX "analytics_reports_config_idx" ON "analytics_reports" ("config_id");--> statement-breakpoint
ALTER TABLE "analytics_reports" ADD CONSTRAINT "analytics_reports_config_id_analytics_report_configs_id_fkey" FOREIGN KEY ("config_id") REFERENCES "analytics_report_configs"("id") ON DELETE SET NULL;
