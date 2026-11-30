-- The tree of groups and services (docs/architecture/deployer-model.html).
-- A group holds groups and services; a service stays a leaf and keeps its legacy project row for
-- collaborators and environments. `groups.project_id` is the bridge: a real project becomes one
-- top-level group, and groups created in the dashboard are rows here.

CREATE TABLE IF NOT EXISTS "groups" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "parent_id" uuid REFERENCES "groups"("id") ON DELETE CASCADE,
    "owner_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
    "name" text NOT NULL,
    "slug" text NOT NULL,
    "description" text,
    "project_id" uuid REFERENCES "projects"("id") ON DELETE SET NULL,
    "reserved" boolean NOT NULL DEFAULT false,
    "created_at" timestamp NOT NULL DEFAULT now(),
    "updated_at" timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "groups_parent_idx" ON "groups" ("parent_id");
CREATE INDEX IF NOT EXISTS "groups_owner_idx" ON "groups" ("owner_id");
CREATE INDEX IF NOT EXISTS "groups_project_idx" ON "groups" ("project_id");
CREATE UNIQUE INDEX IF NOT EXISTS "groups_owner_parent_slug_idx"
    ON "groups" ("owner_id", coalesce("parent_id", '00000000-0000-0000-0000-000000000000'::uuid), "slug");

CREATE TABLE IF NOT EXISTS "group_settings" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "group_id" uuid NOT NULL REFERENCES "groups"("id") ON DELETE CASCADE,
    "key" text NOT NULL,
    "value" jsonb NOT NULL,
    "enforced" boolean NOT NULL DEFAULT false,
    "env_kind" text,
    "created_at" timestamp NOT NULL DEFAULT now(),
    "updated_at" timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "group_settings_group_idx" ON "group_settings" ("group_id");
CREATE UNIQUE INDEX IF NOT EXISTS "group_settings_scope_idx"
    ON "group_settings" ("group_id", "key", coalesce("env_kind", '*'));

CREATE TABLE IF NOT EXISTS "group_environments" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "group_id" uuid NOT NULL REFERENCES "groups"("id") ON DELETE CASCADE,
    "name" text NOT NULL,
    "kind" varchar(32) NOT NULL,
    "order" integer NOT NULL DEFAULT 0,
    "enforced" boolean NOT NULL DEFAULT false,
    "created_at" timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "group_environments_group_idx" ON "group_environments" ("group_id");
CREATE UNIQUE INDEX IF NOT EXISTS "group_environments_name_idx" ON "group_environments" ("group_id", "name");

CREATE TABLE IF NOT EXISTS "group_blueprints" (
    "group_id" uuid PRIMARY KEY REFERENCES "groups"("id") ON DELETE CASCADE,
    "stack" text,
    "primitive" text,
    "builder" text,
    "runner_kind" text,
    "tier" text,
    "owner" text,
    "updated_at" timestamp NOT NULL DEFAULT now()
);

ALTER TABLE "services" ADD COLUMN IF NOT EXISTS "group_id" uuid;
CREATE INDEX IF NOT EXISTS "services_group_idx" ON "services" ("group_id");

CREATE TABLE IF NOT EXISTS "group_service_environments" (
    "service_id" uuid NOT NULL,
    "environment_id" uuid NOT NULL REFERENCES "group_environments"("id") ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "group_service_environments_idx"
    ON "group_service_environments" ("service_id", "environment_id");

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
