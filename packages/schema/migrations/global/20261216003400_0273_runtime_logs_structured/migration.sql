-- 0273_runtime_logs_structured.sql
-- G02: structured application log fields and trace correlation on runtime_logs.
--
-- Existing container-log rows stay valid: the new columns are nullable except
-- `source`, which defaults to 'container' so a row written before this
-- migration (or by the collector) is attributed to the container tail.
-- App-emitted rows set `fields` to a JSON object and `source` to their own
-- writer tag.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- Every column, index, function and trigger is created conditionally so a
-- restored volume that still has the DDL but lost the migration journal can
-- re-run this safely.

ALTER TABLE "runtime_logs" ADD COLUMN IF NOT EXISTS "fields" jsonb;
--> statement-breakpoint
ALTER TABLE "runtime_logs" ADD COLUMN IF NOT EXISTS "traceparent" text;
--> statement-breakpoint
ALTER TABLE "runtime_logs" ADD COLUMN IF NOT EXISTS "trace_id" text;
--> statement-breakpoint
ALTER TABLE "runtime_logs" ADD COLUMN IF NOT EXISTS "span_id" text;
--> statement-breakpoint
ALTER TABLE "runtime_logs" ADD COLUMN IF NOT EXISTS "organization_id" text;
--> statement-breakpoint
ALTER TABLE "runtime_logs" ADD COLUMN IF NOT EXISTS "source" text DEFAULT 'container' NOT NULL;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "runtime_logs_deployment_occurred_id_idx"
    ON "runtime_logs" ("deployment_id", "occurred_at" DESC, "id" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_logs_service_env_occurred_idx"
    ON "runtime_logs" ("service_id", "environment", "occurred_at" DESC, "id" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_logs_org_service_occurred_idx"
    ON "runtime_logs" ("organization_id", "service_id", "occurred_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_logs_fields_gin_idx"
    ON "runtime_logs" USING gin ("fields" jsonb_path_ops);
--> statement-breakpoint

-- ── RUNTIME LOG CHANGE NOTIFICATIONS ───────────────────────────────────────
-- The log tail / live view uses LISTEN deployer_runtime_logs_changes instead
-- of polling. Statement-level triggers notify once per statement; the payload
-- is only the table name, and the reader re-queries the authoritative rows.

CREATE OR REPLACE FUNCTION "deployer_notify_runtime_logs_change"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    PERFORM pg_notify('deployer_runtime_logs_changes', TG_TABLE_NAME);
    RETURN NULL;
END;
$$;
--> statement-breakpoint

DROP TRIGGER IF EXISTS "runtime_logs_change_notify" ON "runtime_logs";
--> statement-breakpoint
CREATE TRIGGER "runtime_logs_change_notify"
    AFTER INSERT OR UPDATE OR DELETE ON "runtime_logs"
    FOR EACH STATEMENT
    EXECUTE FUNCTION "deployer_notify_runtime_logs_change"();
