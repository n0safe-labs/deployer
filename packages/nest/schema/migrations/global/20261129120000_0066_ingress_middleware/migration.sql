CREATE TABLE IF NOT EXISTS "middleware_definitions" (
    "id"            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "name"          text NOT NULL,
    "kind"          text NOT NULL,
    "kind_version"  integer NOT NULL DEFAULT 1,
    "scope_kind"    text NOT NULL DEFAULT 'global',
    "group_id"      uuid REFERENCES "groups"("id")   ON DELETE CASCADE,
    "service_id"    uuid REFERENCES "services"("id") ON DELETE CASCADE,
    "owner"         text NOT NULL DEFAULT 'operator',
    "description"   text,
    "config"        jsonb NOT NULL DEFAULT '{}'::jsonb,
    "enabled"       boolean NOT NULL DEFAULT true,
    -- Optimistic concurrency. Every PATCH sends it back; a mismatch is 409.
    "row_version"   integer NOT NULL DEFAULT 1,
    "created_at"    timestamp NOT NULL DEFAULT now(),
    "updated_at"    timestamp NOT NULL DEFAULT now(),
    CONSTRAINT "middleware_definitions_kind_version_check"
        CHECK ("kind_version" >= 1),
    CONSTRAINT "middleware_definitions_owner_check"
        CHECK ("owner" IN ('operator', 'generated')),
    CONSTRAINT "middleware_definitions_scope_check" CHECK (
        ("scope_kind" = 'global'  AND "group_id" IS NULL     AND "service_id" IS NULL)
     OR ("scope_kind" = 'group'   AND "group_id" IS NOT NULL AND "service_id" IS NULL)
     OR ("scope_kind" = 'service' AND "service_id" IS NOT NULL AND "group_id" IS NULL)
    ),
    CONSTRAINT "middleware_definitions_row_version_check" CHECK ("row_version" >= 1)
);

CREATE INDEX IF NOT EXISTS "middleware_definitions_kind_idx"
    ON "middleware_definitions" ("kind");
CREATE INDEX IF NOT EXISTS "middleware_definitions_group_idx"
    ON "middleware_definitions" ("group_id");
CREATE INDEX IF NOT EXISTS "middleware_definitions_service_idx"
    ON "middleware_definitions" ("service_id");

-- The legacy bug, fixed: unique(service_id, name) never constrained global rows.
CREATE UNIQUE INDEX IF NOT EXISTS "middleware_definitions_global_name_uq"
    ON "middleware_definitions" ("name")
    WHERE "scope_kind" = 'global';
CREATE UNIQUE INDEX IF NOT EXISTS "middleware_definitions_scoped_name_uq"
    ON "middleware_definitions" ("scope_kind", coalesce("group_id", "service_id"), "name")
    WHERE "scope_kind" <> 'global';

-- ── 2. Values (base config stays on the definition; this is the delta) ─────
CREATE TABLE IF NOT EXISTS "middleware_values" (
    "id"            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "definition_id" uuid NOT NULL REFERENCES "middleware_definitions"("id") ON DELETE CASCADE,
    "scope_kind"    text NOT NULL,
    "group_id"      uuid REFERENCES "groups"("id")   ON DELETE CASCADE,
    "service_id"    uuid REFERENCES "services"("id") ON DELETE CASCADE,
    -- NULL = every environment kind (doc 22 §2.5 step 3).
    "env_kind"      text,
    "config"        jsonb NOT NULL DEFAULT '{}'::jsonb,
    "enforced"      boolean NOT NULL DEFAULT false,
    "created_at"    timestamp NOT NULL DEFAULT now(),
    "updated_at"    timestamp NOT NULL DEFAULT now(),
    CONSTRAINT "middleware_values_scope_check" CHECK (
        ("scope_kind" = 'global'  AND "group_id" IS NULL     AND "service_id" IS NULL)
     OR ("scope_kind" = 'group'   AND "group_id" IS NOT NULL AND "service_id" IS NULL)
     OR ("scope_kind" = 'service' AND "service_id" IS NOT NULL AND "group_id" IS NULL)
    ),
    CONSTRAINT "middleware_values_env_kind_check"
        CHECK ("env_kind" IS NULL OR "env_kind" IN ('production','staging','development','custom'))
);

CREATE INDEX IF NOT EXISTS "middleware_values_definition_idx"
    ON "middleware_values" ("definition_id");
CREATE INDEX IF NOT EXISTS "middleware_values_group_idx"
    ON "middleware_values" ("group_id");
CREATE INDEX IF NOT EXISTS "middleware_values_service_idx"
    ON "middleware_values" ("service_id");

CREATE UNIQUE INDEX IF NOT EXISTS "middleware_values_global_env_uq"
    ON "middleware_values" ("definition_id", coalesce("env_kind", '*'))
    WHERE "scope_kind" = 'global';
CREATE UNIQUE INDEX IF NOT EXISTS "middleware_values_scoped_env_uq"
    ON "middleware_values" (
        "definition_id", "scope_kind",
        coalesce("group_id", "service_id"),
        coalesce("env_kind", '*')
    )
    WHERE "scope_kind" <> 'global';

-- ── 3. Chains ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "middleware_chains" (
    "id"            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "name"          text NOT NULL,
    "scope_kind"    text NOT NULL DEFAULT 'global',
    "group_id"      uuid REFERENCES "groups"("id")   ON DELETE CASCADE,
    "service_id"    uuid REFERENCES "services"("id") ON DELETE CASCADE,
    "owner"         text NOT NULL DEFAULT 'operator',
    "description"   text,
    "enabled"       boolean NOT NULL DEFAULT true,
    "row_version"   integer NOT NULL DEFAULT 1,
    "created_at"    timestamp NOT NULL DEFAULT now(),
    "updated_at"    timestamp NOT NULL DEFAULT now(),
    CONSTRAINT "middleware_chains_owner_check"
        CHECK ("owner" IN ('operator', 'generated')),
    CONSTRAINT "middleware_chains_scope_check" CHECK (
        ("scope_kind" = 'global'  AND "group_id" IS NULL     AND "service_id" IS NULL)
     OR ("scope_kind" = 'group'   AND "group_id" IS NOT NULL AND "service_id" IS NULL)
     OR ("scope_kind" = 'service' AND "service_id" IS NOT NULL AND "group_id" IS NULL)
    )
);

CREATE INDEX IF NOT EXISTS "middleware_chains_group_idx"
    ON "middleware_chains" ("group_id");
CREATE INDEX IF NOT EXISTS "middleware_chains_service_idx"
    ON "middleware_chains" ("service_id");

CREATE UNIQUE INDEX IF NOT EXISTS "middleware_chains_global_name_uq"
    ON "middleware_chains" ("name")
    WHERE "scope_kind" = 'global';
CREATE UNIQUE INDEX IF NOT EXISTS "middleware_chains_scoped_name_uq"
    ON "middleware_chains" ("scope_kind", coalesce("group_id", "service_id"), "name")
    WHERE "scope_kind" <> 'global';

-- ── 4. Chain entries (order is the only authoritative ordering) ────────────
CREATE TABLE IF NOT EXISTS "middleware_chain_entries" (
    "id"            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "chain_id"      uuid NOT NULL REFERENCES "middleware_chains"("id")      ON DELETE CASCADE,
    "definition_id" uuid NOT NULL REFERENCES "middleware_definitions"("id") ON DELETE RESTRICT,
    "position"      integer NOT NULL,
    "overrides"     jsonb NOT NULL DEFAULT '{}'::jsonb,
    "enabled"       boolean NOT NULL DEFAULT true,
    "created_at"    timestamp NOT NULL DEFAULT now(),
    CONSTRAINT "middleware_chain_entries_position_check" CHECK ("position" >= 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS "middleware_chain_entries_position_uq"
    ON "middleware_chain_entries" ("chain_id", "position");
CREATE UNIQUE INDEX IF NOT EXISTS "middleware_chain_entries_definition_uq"
    ON "middleware_chain_entries" ("chain_id", "definition_id");
CREATE INDEX IF NOT EXISTS "middleware_chain_entries_definition_idx"
    ON "middleware_chain_entries" ("definition_id");

-- ── 5. Routes ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "ingress_routes" (
    "id"            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    -- Router-name base; the compiler appends `-<lane>` (lane-traefik-config.ts).
    "name"          text NOT NULL,
    "owner"         text NOT NULL DEFAULT 'operator',
    "source"        text NOT NULL,
    "source_ref"    text,
    "service_id"    uuid NOT NULL REFERENCES "services"("id") ON DELETE CASCADE,
    "port"          integer NOT NULL,
    "protocol"      text NOT NULL DEFAULT 'http',
    -- { hosts: string[], pathPrefix: string|null, methods: string[], headers: Record<string,string> }
    "matcher"       jsonb NOT NULL DEFAULT '{}'::jsonb,
    "priority"      integer,
    -- Ordered chain ids. Plain uuid array, validated on write.
    "chains"        jsonb NOT NULL DEFAULT '[]'::jsonb,
    "tls"           text NOT NULL DEFAULT 'inherit',
    -- [{ kind: 'scheme'|'regex', … }]
    "redirects"     jsonb NOT NULL DEFAULT '[]'::jsonb,
    -- { backends: [{ service: string, weight: number }] } — A5
    "split"         jsonb,
    "visibility"    text NOT NULL,
    "enabled"       boolean NOT NULL DEFAULT true,
    "row_version"   integer NOT NULL DEFAULT 1,
    "created_at"    timestamp NOT NULL DEFAULT now(),
    "updated_at"    timestamp NOT NULL DEFAULT now(),
    CONSTRAINT "ingress_routes_owner_check"
        CHECK ("owner" IN ('operator', 'generated')),
    CONSTRAINT "ingress_routes_source_check"
        CHECK ("source" IN ('platform', 'mapping', 'deploy', 'preview')),
    CONSTRAINT "ingress_routes_port_check"  CHECK ("port" BETWEEN 1 AND 65535),
    CONSTRAINT "ingress_routes_protocol_check" CHECK ("protocol" IN ('http', 'https')),
    CONSTRAINT "ingress_routes_tls_check"   CHECK ("tls" IN ('inherit', 'acme', 'edge', 'none')),
    CONSTRAINT "ingress_routes_visibility_check" CHECK ("visibility" IN ('private', 'public')),
    CONSTRAINT "ingress_routes_priority_check"
        CHECK ("priority" IS NULL OR "priority" >= 1),
    -- A split is a routing decision, so it needs at least two backends; the
    -- weights summing to 100 is a zod rule, not a DB rule.
    CONSTRAINT "ingress_routes_split_check"
        CHECK ("split" IS NULL OR jsonb_array_length("split" -> 'backends') >= 2),
    CONSTRAINT "ingress_routes_source_ref_check"
        CHECK ("source" = 'platform' OR "source_ref" IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS "ingress_routes_service_idx"
    ON "ingress_routes" ("service_id");
CREATE INDEX IF NOT EXISTS "ingress_routes_source_idx"
    ON "ingress_routes" ("source", "source_ref");
-- Matching is checked over the candidate set at compile time (§4), not by the DB,
-- because priority may be computed. This index canonicalises generated identity.
CREATE UNIQUE INDEX IF NOT EXISTS "ingress_routes_generated_identity_uq"
    ON "ingress_routes" ("source", "source_ref")
    WHERE "source" <> 'platform' AND "source_ref" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "ingress_routes_platform_name_uq"
    ON "ingress_routes" ("name")
    WHERE "source" = 'platform';
-- Two enabled rows may not share a router base name. Disabled rows are history.
CREATE UNIQUE INDEX IF NOT EXISTS "ingress_routes_enabled_name_uq"
    ON "ingress_routes" ("name")
    WHERE "enabled";

-- ── 6. Published documents ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "ingress_config_snapshots" (
    "id"            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "env_kind"      text NOT NULL,
    "hash"          text NOT NULL,
    "content"       jsonb NOT NULL,
    "reason"        text NOT NULL,
    "actor"         text,
    "source"        text NOT NULL DEFAULT 'publish',
    "restored_from" uuid REFERENCES "ingress_config_snapshots"("id") ON DELETE SET NULL,
    "active"        boolean NOT NULL DEFAULT false,
    "created_at"    timestamp NOT NULL DEFAULT now(),
    CONSTRAINT "ingress_config_snapshots_env_kind_check"
        CHECK ("env_kind" IN ('production','staging','development','custom')),
    CONSTRAINT "ingress_config_snapshots_source_check"
        CHECK ("source" IN ('publish', 'rollback', 'backfill'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "ingress_config_snapshots_hash_uq"
    ON "ingress_config_snapshots" ("hash");
-- At most one live document per environment; the swap is one transaction (A7).
CREATE UNIQUE INDEX IF NOT EXISTS "ingress_config_snapshots_active_uq"
    ON "ingress_config_snapshots" ("env_kind")
    WHERE "active";
CREATE INDEX IF NOT EXISTS "ingress_config_snapshots_created_idx"
    ON "ingress_config_snapshots" ("created_at" DESC);
