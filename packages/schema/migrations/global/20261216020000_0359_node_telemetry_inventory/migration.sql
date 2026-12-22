-- 0359_node_telemetry_inventory.sql
-- H09 F2: remote-node hardware/telemetry snapshots submitted by the node agent,
-- plus the append-only ingest/redaction/refusal audit ledger.
--
-- Every statement is idempotent so a restored volume that kept the DDL can
-- re-run this migration safely. There are no secret columns: the payload and
-- redacted_fields contain only normalized hardware facts and the names of any
-- fields stripped before persistence.

CREATE TABLE IF NOT EXISTS "node_telemetry_snapshots" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "node_id" text NOT NULL,
    "agent_identity" text NOT NULL,
    "source" text DEFAULT 'node-agent' NOT NULL,
    "schema_version" integer NOT NULL,
    "agent_version" text NOT NULL,
    "collected_at" timestamptz NOT NULL,
    "received_at" timestamptz DEFAULT now() NOT NULL,
    "stale_after" timestamptz NOT NULL,
    "expires_at" timestamptz NOT NULL,
    "payload_hash" text NOT NULL,
    "payload_bytes" integer NOT NULL,
    "idempotency_key" text NOT NULL,
    "payload" jsonb NOT NULL,
    "cpu" jsonb NOT NULL,
    "memory" jsonb NOT NULL,
    "disks" jsonb NOT NULL,
    "os" jsonb NOT NULL,
    "gpus" jsonb NOT NULL,
    "network_interfaces" jsonb NOT NULL,
    "redacted_fields" jsonb DEFAULT '[]'::jsonb NOT NULL,
    CONSTRAINT "node_telemetry_snapshots_organization_id_check"
        CHECK (char_length("organization_id") BETWEEN 1 AND 64),
    CONSTRAINT "node_telemetry_snapshots_node_id_check"
        CHECK (char_length("node_id") BETWEEN 1 AND 200),
    CONSTRAINT "node_telemetry_snapshots_agent_identity_check"
        CHECK (char_length("agent_identity") BETWEEN 1 AND 200),
    CONSTRAINT "node_telemetry_snapshots_source_check"
        CHECK ("source" = 'node-agent'),
    CONSTRAINT "node_telemetry_snapshots_schema_version_check"
        CHECK ("schema_version" BETWEEN 1 AND 100),
    CONSTRAINT "node_telemetry_snapshots_agent_version_check"
        CHECK (char_length("agent_version") BETWEEN 1 AND 100),
    CONSTRAINT "node_telemetry_snapshots_payload_hash_check"
        CHECK ("payload_hash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "node_telemetry_snapshots_payload_bytes_check"
        CHECK ("payload_bytes" BETWEEN 1 AND 262144),
    CONSTRAINT "node_telemetry_snapshots_idempotency_key_check"
        CHECK ("idempotency_key" ~ '^node-telemetry:[0-9a-f]{64}$'),
    CONSTRAINT "node_telemetry_snapshots_payload_check"
        CHECK (jsonb_typeof("payload") = 'object' AND octet_length("payload"::text) <= 262144),
    CONSTRAINT "node_telemetry_snapshots_cpu_check"
        CHECK (jsonb_typeof("cpu") = 'object'),
    CONSTRAINT "node_telemetry_snapshots_memory_check"
        CHECK (jsonb_typeof("memory") = 'object'),
    CONSTRAINT "node_telemetry_snapshots_disks_check"
        CHECK (jsonb_typeof("disks") = 'object'),
    CONSTRAINT "node_telemetry_snapshots_os_check"
        CHECK (jsonb_typeof("os") = 'object'),
    CONSTRAINT "node_telemetry_snapshots_gpus_check"
        CHECK (jsonb_typeof("gpus") = 'object' AND jsonb_typeof("gpus"->'available') = 'boolean'),
    CONSTRAINT "node_telemetry_snapshots_network_interfaces_check"
        CHECK (jsonb_typeof("network_interfaces") = 'object'),
    CONSTRAINT "node_telemetry_snapshots_redacted_fields_check"
        CHECK (jsonb_typeof("redacted_fields") = 'array' AND jsonb_array_length("redacted_fields") <= 64),
    CONSTRAINT "node_telemetry_snapshots_time_window_check"
        CHECK ("stale_after" <= "expires_at" AND "expires_at" > "received_at"),
    CONSTRAINT "node_telemetry_snapshots_node_id_cluster_nodes_node_id_fk"
        FOREIGN KEY ("node_id") REFERENCES "cluster_nodes"("node_id") ON DELETE cascade
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "node_telemetry_snapshots_org_idempotency_uniq"
    ON "node_telemetry_snapshots" ("organization_id", "idempotency_key");
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "node_telemetry_snapshots_org_node_collected_hash_uniq"
    ON "node_telemetry_snapshots" ("organization_id", "node_id", "collected_at", "payload_hash");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "node_telemetry_snapshots_org_node_latest_idx"
    ON "node_telemetry_snapshots" ("organization_id", "node_id", "collected_at" DESC, "received_at" DESC);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "node_telemetry_snapshots_org_received_idx"
    ON "node_telemetry_snapshots" ("organization_id", "received_at" DESC);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "node_telemetry_snapshots_node_received_idx"
    ON "node_telemetry_snapshots" ("node_id", "received_at" DESC);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "node_telemetry_snapshots_expires_idx"
    ON "node_telemetry_snapshots" ("expires_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "node_telemetry_ingests" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text,
    "node_id" text,
    "agent_identity" text,
    "payload_hash" text,
    "idempotency_key" text,
    "outcome" text NOT NULL,
    "refusal_code" text,
    "reason" text,
    "redacted_fields" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "payload_bytes" integer,
    "snapshot_id" uuid,
    "received_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "node_telemetry_ingests_outcome_check"
        CHECK ("outcome" IN ('accepted', 'duplicate', 'rejected')),
    CONSTRAINT "node_telemetry_ingests_refusal_coherence_check"
        CHECK (("outcome" = 'rejected' AND "refusal_code" IS NOT NULL) OR ("outcome" <> 'rejected' AND "refusal_code" IS NULL)),
    CONSTRAINT "node_telemetry_ingests_organization_id_check"
        CHECK ("organization_id" IS NULL OR char_length("organization_id") BETWEEN 1 AND 64),
    CONSTRAINT "node_telemetry_ingests_node_id_check"
        CHECK ("node_id" IS NULL OR char_length("node_id") BETWEEN 1 AND 200),
    CONSTRAINT "node_telemetry_ingests_agent_identity_check"
        CHECK ("agent_identity" IS NULL OR char_length("agent_identity") BETWEEN 1 AND 200),
    CONSTRAINT "node_telemetry_ingests_payload_hash_check"
        CHECK ("payload_hash" IS NULL OR "payload_hash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "node_telemetry_ingests_idempotency_key_check"
        CHECK ("idempotency_key" IS NULL OR "idempotency_key" ~ '^node-telemetry:[0-9a-f]{64}$'),
    CONSTRAINT "node_telemetry_ingests_refusal_code_check"
        CHECK ("refusal_code" IS NULL OR char_length("refusal_code") BETWEEN 1 AND 64),
    CONSTRAINT "node_telemetry_ingests_reason_check"
        CHECK ("reason" IS NULL OR char_length("reason") BETWEEN 1 AND 1000),
    CONSTRAINT "node_telemetry_ingests_redacted_fields_check"
        CHECK (jsonb_typeof("redacted_fields") = 'array' AND jsonb_array_length("redacted_fields") <= 64),
    CONSTRAINT "node_telemetry_ingests_payload_bytes_check"
        CHECK ("payload_bytes" IS NULL OR "payload_bytes" BETWEEN 0 AND 262144),
    CONSTRAINT "node_telemetry_ingests_snapshot_id_node_telemetry_snapshots_id_fk"
        FOREIGN KEY ("snapshot_id") REFERENCES "node_telemetry_snapshots"("id") ON DELETE set null
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "node_telemetry_ingests_org_received_idx"
    ON "node_telemetry_ingests" ("organization_id", "received_at" DESC);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "node_telemetry_ingests_node_received_idx"
    ON "node_telemetry_ingests" ("node_id", "received_at" DESC);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "node_telemetry_ingests_outcome_received_idx"
    ON "node_telemetry_ingests" ("outcome", "received_at" DESC);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "node_telemetry_ingests_idempotency_idx"
    ON "node_telemetry_ingests" ("organization_id", "idempotency_key");
--> statement-breakpoint
