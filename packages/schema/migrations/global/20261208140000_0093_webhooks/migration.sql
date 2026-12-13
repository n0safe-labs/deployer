-- 0093_webhooks.sql
-- FEAT-082: generic signed outbound webhooks over the transactional outbox.
--
-- A subscription is configuration: which platform events leave the process and
-- where they go. The events themselves stay in `local_event_outbox`; this
-- feature never creates a second event source. One delivery row per
-- (event, subscription) is the idempotency record; one attempt row per HTTP
-- request is the ledger.
--
-- `headers` and `secret` are written by the encrypted column codecs, so these
-- are ordinary text/jsonb columns holding ciphertext. Everything else is
-- non-secret configuration returned to an authenticated caller.

CREATE TYPE "webhook_delivery_status" AS ENUM (
    'pending',
    'delivering',
    'retrying',
    'delivered',
    'failed',
    'dead-letter'
);
CREATE TYPE "webhook_attempt_status" AS ENUM ('delivered', 'failed');

CREATE TABLE IF NOT EXISTS "webhook_subscriptions" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "name" text NOT NULL,
    -- http(s) only; validated against the SSRF guard before insert and at send.
    "url" text NOT NULL,
    "event_types" jsonb NOT NULL DEFAULT '[]'::jsonb,
    "enabled" boolean NOT NULL DEFAULT true,
    "active" boolean NOT NULL DEFAULT true,
    -- Sealed: `headers` is a jsonb scalar envelope, `secret` a text envelope.
    "headers" jsonb,
    "secret" text NOT NULL,
    "secret_rotated_at" timestamp,
    "timeout_ms" integer NOT NULL DEFAULT 10000,
    "max_attempts" integer NOT NULL DEFAULT 5,
    "backoff_base_ms" integer NOT NULL DEFAULT 1000,
    "backoff_max_ms" integer NOT NULL DEFAULT 60000,
    "created_at" timestamp NOT NULL DEFAULT now(),
    "updated_at" timestamp NOT NULL DEFAULT now(),
    CONSTRAINT "webhook_subscriptions_max_attempts_check"
        CHECK ("max_attempts" BETWEEN 1 AND 10),
    CONSTRAINT "webhook_subscriptions_backoff_check"
        CHECK ("backoff_max_ms" >= "backoff_base_ms"),
    CONSTRAINT "webhook_subscriptions_timeout_check"
        CHECK ("timeout_ms" BETWEEN 1000 AND 30000)
);

CREATE INDEX IF NOT EXISTS "webhook_subscriptions_enabled_idx"
    ON "webhook_subscriptions" ("enabled", "active");

CREATE TABLE IF NOT EXISTS "webhook_deliveries" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "subscription_id" uuid NOT NULL
        REFERENCES "webhook_subscriptions"("id") ON DELETE CASCADE,
    "event_id" uuid NOT NULL,
    -- The normalized type the subscriber selected (e.g. deployment.failed).
    "event_type" text NOT NULL,
    "status" "webhook_delivery_status" NOT NULL DEFAULT 'pending',
    "attempts" integer NOT NULL DEFAULT 0,
    "max_attempts" integer NOT NULL,
    "next_attempt_at" timestamp NOT NULL DEFAULT now(),
    -- Null when the target never answered (DNS/TLS/timeout).
    "last_status_code" integer,
    -- Bounded and redacted before the write.
    "last_error" text,
    -- Redacted envelope data: { aggregateType, aggregateId, data }.
    "payload" jsonb NOT NULL,
    "occurred_at" timestamp NOT NULL,
    "locked_at" timestamp,
    "completed_at" timestamp,
    "created_at" timestamp NOT NULL DEFAULT now(),
    "updated_at" timestamp NOT NULL DEFAULT now()
);

-- The idempotency key: a retried outbox event cannot open a second delivery.
CREATE UNIQUE INDEX IF NOT EXISTS "webhook_deliveries_subscription_event_idx"
    ON "webhook_deliveries" ("subscription_id", "event_id");
CREATE INDEX IF NOT EXISTS "webhook_deliveries_due_idx"
    ON "webhook_deliveries" ("status", "next_attempt_at");
CREATE INDEX IF NOT EXISTS "webhook_deliveries_subscription_created_idx"
    ON "webhook_deliveries" ("subscription_id", "created_at");
CREATE INDEX IF NOT EXISTS "webhook_deliveries_created_idx"
    ON "webhook_deliveries" ("created_at");

CREATE TABLE IF NOT EXISTS "webhook_delivery_attempts" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "delivery_id" uuid NOT NULL
        REFERENCES "webhook_deliveries"("id") ON DELETE CASCADE,
    "attempt" integer NOT NULL,
    "status" "webhook_attempt_status" NOT NULL,
    "status_code" integer,
    "error" text,
    -- Redacted request snapshot; never a signature, secret or custom header.
    "request_payload" jsonb,
    -- Bounded, redacted response body.
    "response_body" text,
    "started_at" timestamp NOT NULL,
    "finished_at" timestamp NOT NULL,
    "created_at" timestamp NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "webhook_delivery_attempts_delivery_attempt_idx"
    ON "webhook_delivery_attempts" ("delivery_id", "attempt");
CREATE INDEX IF NOT EXISTS "webhook_delivery_attempts_created_idx"
    ON "webhook_delivery_attempts" ("created_at");
