-- 0284_runtime_port_leases.sql
-- G04: node-scoped runtime port leases.

CREATE TABLE IF NOT EXISTS "runtime_port_leases" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "environment_id" uuid,
    "environment" text,
    "service_id" uuid NOT NULL,
    "deployment_id" text NOT NULL,
    "workload_id" text NOT NULL,
    "node_id" text NOT NULL,
    "process_id" uuid,
    "port" integer NOT NULL,
    "protocol" text NOT NULL,
    "status" text DEFAULT 'active' NOT NULL,
    "reason" text,
    "released_at" timestamp with time zone,
    "expires_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_port_leases_protocol_check"
        CHECK ("protocol" IN ('tcp', 'udp')),
    CONSTRAINT "runtime_port_leases_status_check"
        CHECK ("status" IN ('active', 'released', 'expired')),
    CONSTRAINT "runtime_port_leases_port_check"
        CHECK ("port" BETWEEN 1 AND 65535)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "runtime_port_leases_active_node_port_uidx"
    ON "runtime_port_leases" ("node_id", "port", "protocol")
    WHERE "status" = 'active';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_port_leases_scope_status_idx"
    ON "runtime_port_leases" ("organization_id", "service_id", "deployment_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_port_leases_status_expires_idx"
    ON "runtime_port_leases" ("status", "expires_at");
