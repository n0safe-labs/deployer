-- 0077_log_drains.sql
-- Outbound log drains: configuration + one delivery ledger per batch.
--
-- The local log rows are the record and are never moved or copied here. A drain is
-- an optional copy to an operator-chosen endpoint; a destination failure can only
-- mark the delivery ledger, never a deployment or a deployment_logs row.
--
-- `headers` and `token` are written by the encrypted column codecs, so these are
-- ordinary text/jsonb columns holding ciphertext. Everything else is non-secret.

CREATE TYPE "log_drain_kind" AS ENUM ('webhook', 'loki', 'otlp');
CREATE TYPE "log_drain_delivery_status" AS ENUM (
    'retrying',
    'delivered',
    'failed',
    'dead-letter'
);

CREATE TABLE IF NOT EXISTS "log_drains" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "name" text NOT NULL,
    "kind" "log_drain_kind" NOT NULL,
    "url" text NOT NULL,
    "enabled" boolean NOT NULL DEFAULT true,
    -- Sealed: `headers` is a jsonb scalar envelope, `token` a text envelope.
    "headers" jsonb,
    "token" text,
    "filters" jsonb NOT NULL DEFAULT '{}'::jsonb,
    "batch_size" integer NOT NULL DEFAULT 100,
    "flush_interval_ms" integer NOT NULL DEFAULT 5000,
    "created_at" timestamp NOT NULL DEFAULT now(),
    "updated_at" timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "log_drains_enabled_idx"
    ON "log_drains" ("enabled");

CREATE TABLE IF NOT EXISTS "log_drain_deliveries" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "drain_id" uuid NOT NULL REFERENCES "log_drains"("id") ON DELETE CASCADE,
    "status" "log_drain_delivery_status" NOT NULL,
    "batch_size" integer NOT NULL,
    "attempts" integer NOT NULL DEFAULT 0,
    -- Null when the target never answered (DNS/TLS/timeout); an HTTP status otherwise.
    "status_code" integer,
    -- Bounded and redacted before the write.
    "error" text,
    "first_attempt_at" timestamp NOT NULL,
    "last_attempt_at" timestamp NOT NULL,
    "delivered_at" timestamp,
    "created_at" timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "log_drain_deliveries_drain_created_idx"
    ON "log_drain_deliveries" ("drain_id", "created_at");
CREATE INDEX IF NOT EXISTS "log_drain_deliveries_created_idx"
    ON "log_drain_deliveries" ("created_at");
