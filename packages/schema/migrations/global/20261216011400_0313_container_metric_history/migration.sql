-- 0313_container_metric_history.sql
-- G10: persisted, throttled container metric history.
--
-- The live metrics stream is sampled about twice a second; the runtime records
-- a throttled subset here (and prunes past retention) so the container detail
-- screen can draw history after a reload without inventing samples.
--
-- IDEMPOTENCY: table and indexes are created conditionally so a restored volume
-- that kept the DDL but lost the migration journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "container_metric_samples" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "container_id" text NOT NULL,
    "container_name" text,
    "node_id" text,
    "cpu" double precision NOT NULL,
    "memory" double precision NOT NULL,
    "network_rx_kb" double precision NOT NULL,
    "network_tx_kb" double precision NOT NULL,
    "io_read_kb" double precision NOT NULL,
    "io_write_kb" double precision NOT NULL,
    "sampled_at" timestamp with time zone NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "container_metric_samples_container_sampled_idx"
    ON "container_metric_samples" ("container_id", "sampled_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "container_metric_samples_sampled_at_idx"
    ON "container_metric_samples" ("sampled_at");
