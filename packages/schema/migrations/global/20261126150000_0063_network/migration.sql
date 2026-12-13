-- Ports, bindings and boundary policies: declarations owned by the tree.
CREATE TABLE IF NOT EXISTS "service_ports" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "service_id" uuid NOT NULL,
    "name" text NOT NULL,
    "number" integer NOT NULL,
    "protocol" varchar(16) NOT NULL,
    "exposure_kind" varchar(16) NOT NULL,
    "exposure_group_id" uuid,
    "confirmed" boolean NOT NULL DEFAULT true,
    "created_at" timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "service_ports_number_idx" ON "service_ports" ("service_id", "number", "protocol");
CREATE INDEX IF NOT EXISTS "service_ports_service_idx" ON "service_ports" ("service_id");

CREATE TABLE IF NOT EXISTS "service_bindings" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "consumer_id" uuid NOT NULL,
    "provider_port_id" uuid NOT NULL REFERENCES "service_ports"("id") ON DELETE CASCADE,
    "alias" text NOT NULL,
    "env_var" text,
    "consumer_env_id" uuid,
    "provider_env_id" uuid,
    "created_at" timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "service_bindings_consumer_idx" ON "service_bindings" ("consumer_id");

CREATE TABLE IF NOT EXISTS "network_policies" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "group_id" uuid NOT NULL REFERENCES "groups"("id") ON DELETE CASCADE,
    "effect" varchar(8) NOT NULL,
    "from_service_id" uuid,
    "to_service_id" uuid,
    "port" integer,
    "created_at" timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "network_policies_group_idx" ON "network_policies" ("group_id");
