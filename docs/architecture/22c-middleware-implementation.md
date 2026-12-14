# 22c — Middleware implementation plan: schema, contracts, resolver, compiler, migration

> **Status:** implementation plan. Executable without further design decisions.
> **Implements:** `22-network-middleware.md` (model), `22a-middleware-kind-catalog.md`
> (the 22 kinds), `22b-middleware-ux.md` (console contract).
> **Scope:** HTTP ingress only. Every statement about existing code cites the file.
> **Rule:** where this document and doc 22 disagree, §0.3 is the authoritative
> amendment list. Do not re-litigate; those deltas are deliberate.

---

## 0. How to read this, and what it overrides

### 0.1 The five artifacts built

| Artifact | Where it lives | Phase |
| --- | --- | --- |
| Six Postgres tables + one migration | `packages/schema/src/global/traefik/`, `packages/schema/migrations/global/20261129120000_0066_ingress_middleware/migration.sql` | P1 |
| Kind registry (22 kinds, pure) | `apps/api/tier/fleet/src/modules/ingress/kinds/` (planned) | P0/P1 |
| Resolver (pure) | `apps/api/tier/fleet/src/modules/ingress/resolve/` (planned) | P1 |
| Compiler (pure) | the platform-ingress compiler module under `apps/api/shared/src/core/modules/platform-ingress/services/` | P0/P4 |
| Contracts (fleet + project) | `packages/contracts/fleet/modules/ingress/` (exists), `packages/contracts/project/modules/ingress/` (planned) | P2 |

The fleet service is `apps/api/tier/fleet` (`@deployer/svc-fleet`). Every new
fleet path below is relative to `apps/api/tier/fleet/src/modules/ingress/`.
The shared package is `@deployer/shared` and must stay a leaf: the compiler, the
canonical-JSON hasher and the lane builder are pure functions there; the resolver
and the kind registry are fleet-side because they read table-shaped data.

### 0.2 Layering that must not be violated

```
shared (pure)            kinds' renderers are pure; compiler; canonical JSON; hasher
   ▲
fleet (owns tables)      resolver, registry, repositories, publish pipeline
   ▲
bff (composes screens)   calls fleet + project, never re-derives a chain
```

`apps/api/shared/AGENTS.md`: shared imports nothing from an app. The compiler
therefore takes plain values (`routes`, `definitions`, `chains`, `lanes`,
`services`) and returns `LaneTraefikConfig`; it does not import a fleet type.

### 0.3 Amendments to docs 22/22a/22b (normative)

| # | Amendment | Reason |
| --- | --- | --- |
| A1 | New tables `middleware_definitions`, `middleware_values`, `middleware_chains`, `middleware_chain_entries`, `ingress_routes`, `ingress_config_snapshots` instead of extending `traefik_middlewares` / `traefik_domain_routes` in place. Legacy tables stay untouched and dual-written only in P1. | Doc 22 §9 proposed in-place extension. The legacy `type` enum cannot express 22 kinds, `traefik_domain_routes` has no scope/env/owner/version, and dual-write is safer against a new table than a widened old one. Legacy rows are the migration source and the P0 rollback target. |
| A2 | Rendered middleware id is `mw-<definitionId hex, 12 chars>-<kind>` (not 8). | 8 hex = 32 bits: a collision becomes likely around 77k definitions and would silently merge two middlewares. 12 hex (48 bits) is stable, diffable and collision-free in practice; the compiler still asserts uniqueness. |
| A3 | `ingressSetChainEntries` takes an ordered array and derives `position = index`; the wire has no `position` field. | A client-supplied position can interleave into two rows with the same position. Deriving makes `unique(chain_id, position)` and a single delete-then-insert write correct by construction. |
| A4 | A rendered definition object carries `-<envKind>` in its id **only when** that definition is referenced with more than one `envKind` in the same document. | One ingress serves every environment at once. Doc 22 §6's "one object per environment" is only true per `(definition, envKind)`; the suffix must appear exactly when it is needed or the diff is noisy. |
| A5 | `ingress_routes.split` stores compile-time service keys and weights, never URLs. | The URL is runtime data (`services` map). A stored URL goes stale on redeploy and makes the document non-deterministic. |
| A6 | `middleware_chain_entries.definition_id` is `ON DELETE RESTRICT`. | `MIDDLEWARE_IN_USE` (409) must be the database truth, not an application check that a second writer can bypass. |
| A7 | Publish takes a per-environment advisory transaction lock and swaps the `active` snapshot row in one transaction. | Doc 22 H3 ("per-tenant serialized, one atomic swap"). Without the lock two publishes interleave between insert and swap. |
| A8 | `ingress_config_snapshots.active` + `unique(env_kind) WHERE active` replaces a separate pointer table. | One row set, one invariant, and "what Traefik polls" is one indexed lookup. |

---

## 1. Postgres schema

### 1.1 Conventions this follows (verified)

Paths in this table and in §1.3 are relative to `packages/schema/`.

| Convention | Example in the repo |
| --- | --- |
| Drizzle `pgTable('snake_case', {…}, (t) => [ index('…').on(…) ])`; one file per domain under `src/global/<domain>/` | `src/global/project/group.ts`, `src/global/project/service-settings.ts` |
| `uuid('id').primaryKey().defaultRandom()` for new tables; `text` ids only on legacy tables | `group.ts:31`, `domain.ts:159` |
| `timestamp('created_at').$defaultFn(() => new Date()).notNull()` | `group.ts:45-46`, `service-settings.ts:37-43` |
| `jsonb` for structured config, `json` only where legacy already used it | `group.ts:70` (`jsonb`), `traefik/index.ts:637` (`json`) |
| **Partial** unique indexes for NULL-scoped rows; plain unique is wrong because Postgres treats NULLs as distinct | `src/global/project/variable-group.ts:103-109` with the comment that says exactly this; `src/global/identity/authz.ts:137` |
| `coalesce(col, literal)` inside a unique index for "null means *" | `group.ts:76`, `group_settings` in `migrations/global/20261126120000_0062_groups/migration.sql` |
| `check(...)` for shape invariants that a type cannot express | `authz.ts:127-133` |
| One hand-written `migration.sql` per numbered directory, generated by `bun --cwd packages/schema run db:global:generate` | `migrations/global/20261128130000_0065_service_settings/migration.sql` |
| Every table claimed in `TABLE_OWNERSHIP`, multi-writer tables in `SHARED_TABLES`, enforced by `table-ownership.spec.ts` | `src/ownership/table-ownership.ts:92-305` |

### 1.2 The migration, complete

Add these tables to `packages/schema/src/global/traefik/index.ts`, mirroring this DDL, then
generate `packages/schema/migrations/global/20261129120000_0066_ingress_middleware/migration.sql`
with the extension numbers sequential after `0065`. The SQL below is the file
content; the Drizzle schema must produce it byte-for-byte (the generator diff is
the acceptance check).

```sql
-- Middleware model (docs/architecture/22-network-middleware.md, 22c).
-- Six tables, fleet-owned. Legacy traefik_middlewares / traefik_domain_routes
-- are NOT altered: they remain the P1 backfill source and the rollback target.

-- ── 1. Definitions ─────────────────────────────────────────────────────────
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
```

### 1.3 Drizzle specifics that the generator cannot infer

- Two `uniqueIndex(...)` in the same table callback may carry `.where(sql\`…\`)`;
  the pattern is already used at `src/global/project/variable-group.ts:103`.
  `coalesce(...)` inside `.on(...)` is `sql` — `group.ts:76` shows the exact form.
- `check('name', sql\`…\`)` goes first in the callback array, matching
  `src/global/identity/authz.ts:127`.
- `jsonb('matcher').$type<RouteMatcher>().notNull().default({})` — typed jsonb is
  the house style (`traefik/index.ts:640`, `group.ts:70`).
- The migration directory is named `<YYYYMMDDHHMMSS>_<NNNN>_<slug>` with a single
  `migration.sql` and no journal (`AGENTS.md`, schema section).

### 1.4 Ownership registration

Add to `TABLE_OWNERSHIP` in `packages/schema/src/ownership/table-ownership.ts`,
in the `traefik:` block (currently lines 217-229), keeping alphabetical intent:

```ts
// ── ingress middleware model (22c) ──────────────────────────────────────
middleware_definitions: 'fleet',
middleware_values: 'fleet',
middleware_chains: 'fleet',
middleware_chain_entries: 'fleet',
ingress_routes: 'fleet',
ingress_config_snapshots: 'fleet',
```

Add one `SHARED_TABLES` entry, because the service page lists routes and the BFF
must not call fleet twice for one screen:

```ts
{
    table: 'ingress_routes',
    writer: 'fleet',
    readers: ['project'],
    reason: "a service's Networking tab lists the routes that reach it, and the service page is composed by the project tier. Only fleet decides what a route IS (it compiles them), so fleet is the single writer; project reads name, matcher, priority and source to render the read-only list.",
},
```

`middleware_definitions`, `middleware_chains` and `middleware_values` stay
single-owner: the dashboard's chain/definition editors are fleet screens, and the
service page shows the *resolved* chain through `ingressEffectiveChain`, not rows.

Exit check: `bun --cwd packages/schema test table-ownership` and
`bun run check:module-claims` pass.

### 1.5 Invariants the database enforces (and the tests assert)

1. A global definition name is unique; a scoped name is unique per scope. (The
   legacy index at `traefik/index.ts:921` never achieved this.)
2. One value row per `(definition, scope, env_kind)` where NULL env is still one row.
3. One entry per `(chain, position)` and one entry per `(chain, definition)`.
4. Deleting a definition referenced by a chain fails with `23503` → API maps to
   `MIDDLEWARE_IN_USE` 409 (A6).
5. At most one `active` snapshot per `env_kind`.
6. Deleting a group/service cascades definitions, values, chains, entries and routes.
7. `source='platform'` rows never collide by name; generated rows never collide by
   `(source, source_ref)`.
8. **Reference scope containment.** A chain may only reference a definition whose
   scope is an ancestor-or-self of the chain's scope (a global chain may reference
   anything; a group chain may reference global + its subtree; a service chain may
   reference global + its own service). Enforced on write (`CHAIN_ORDER_INVALID`
   with the offending pair). Combined with the FK `RESTRICT`, this is what keeps a
   service delete from being blocked by a foreign chain entry: no foreign reference
   can exist. If a cross-subtree reference is ever needed, move the definition up,
   do not weaken the FK.

---

## 2. oRPC contracts

### 2.1 Package layout

```
packages/contracts/fleet/modules/ingress/
    schemas.ts      // zod only, no oc
    contracts.ts    // oc.* builders
    index.ts        // export * + ingressContract router

packages/contracts/project/modules/ingress/
    schemas.ts
    contracts.ts
    index.ts
```

Register `ingress: ingressContract` in `packages/contracts/fleet/index.ts`
(`fleetServiceContract`, beside `reachability`) and export the module. Mirror it in
`apps/api/tier/bff/src/orpc/app-contract.ts` — the two copies must stay identical
(`scripts/check-service-surface-parity.ts`).

Every contract uses the house shape:

```ts
const definitionOps = standard.zod(middlewareDefinitionSchema, 'middlewareDefinition')

export const ingressCreateMiddlewareContract = definitionOps
    .create()
    .path('/ingress/middlewares')
    .input((b) => b.body(createMiddlewareInputSchema))
    .output((b) => b.body(middlewareDefinitionSchema))
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        e('MIDDLEWARE_CONTRACT_INVALID').message('…').status(422)
            .data(middlewareIssueListSchema),
        e('MIDDLEWARE_UNSUPPORTED').message('…').status(422)
            .data(middlewareIssueListSchema),
    ])
    .build()
```

`standardDomainErrorContracts` supplies `NOT_FOUND`/`VALIDATION`/`CONFLICT`/
`FORBIDDEN` (`packages/transport/orpc/src/standard-errors.ts:208`); the domain
codes are appended after the spread, per that file's own example.

### 2.2 Shared schemas (`schemas.ts`)

```ts
import z from 'zod/v4'

export const middlewareNameSchema = z
    .string()
    .min(2)
    .max(63)
    .regex(/^[a-z][a-z0-9-]*$/, 'lowercase letters, digits and dashes')

export const envKindSchema = z.enum(['production', 'staging', 'development', 'custom'])

export const ingressScopeSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('global') }),
    z.object({ kind: z.literal('group'), groupId: z.uuid() }),
    z.object({ kind: z.literal('service'), serviceId: z.uuid() }),
])

export const routeMatcherSchema = z.object({
    hosts: z.array(z.string().min(1).max(253)).min(1),
    pathPrefix: z.string().max(255).regex(/^\/[A-Za-z0-9/_.-]*$/).nullable(),
    methods: z.array(z.enum(['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS'])).default([]),
    headers: z.record(z.string(), z.string()).default({}),
})

export const redirectRuleSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('scheme'), to: z.enum(['http','https']), permanent: z.boolean() }),
    z.object({ kind: z.literal('regex'), regex: z.string().min(1), replacement: z.string().min(1), permanent: z.boolean() }),
])

export const routeSplitSchema = z.object({
    backends: z.array(z.object({
        service: z.string().min(1).max(63),   // key in the compile services map
        weight: z.number().int().min(1).max(99),
    })).min(2).max(8),
}).refine((s) => s.backends.reduce((n, b) => n + b.weight, 0) === 100, 'weights must sum to 100')

export const middlewareDefinitionSchema = z.object({
    id: z.uuid(),
    name: middlewareNameSchema,
    kind: z.string().min(1).max(64),
    kindVersion: z.number().int().positive(),
    scope: ingressScopeSchema,
    owner: z.enum(['operator','generated']),
    description: z.string().max(2048).nullable(),
    config: z.record(z.string(), z.unknown()),
    enabled: z.boolean(),
    rowVersion: z.number().int().positive(),
    createdAt: z.string(),
    updatedAt: z.string(),
})

export const middlewareValueSchema = z.object({
    id: z.uuid(),
    definitionId: z.uuid(),
    scope: ingressScopeSchema,
    envKind: envKindSchema.nullable(),
    config: z.record(z.string(), z.unknown()),
    enforced: z.boolean(),
})

export const chainEntrySchema = z.object({
    definitionId: z.uuid(),
    overrides: z.record(z.string(), z.unknown()),
    enabled: z.boolean(),
})

export const chainEntryViewSchema = chainEntrySchema.extend({
    position: z.number().int().nonnegative(),
    kind: z.string(),
    label: z.string(),
    summary: z.string(),          // "rate limit 100 r/s, burst 50"
    definitionEnabled: z.boolean(),
})

export const middlewareChainSchema = z.object({
    id: z.uuid(),
    name: middlewareNameSchema,
    scope: ingressScopeSchema,
    owner: z.enum(['operator','generated']),
    description: z.string().max(2048).nullable(),
    enabled: z.boolean(),
    rowVersion: z.number().int().positive(),
    entries: z.array(chainEntryViewSchema),
})

export const ingressRouteSchema = z.object({
    id: z.uuid(),
    name: z.string().min(1).max(63),
    owner: z.enum(['operator','generated']),
    source: z.enum(['platform','mapping','deploy','preview']),
    sourceRef: z.string().nullable(),
    matcher: routeMatcherSchema,
    priority: z.number().int().min(1).nullable(),
    effectivePriority: z.number().int().min(1),
    target: z.object({
        serviceId: z.uuid(),
        port: z.number().int().min(1).max(65535),
        protocol: z.enum(['http','https']),
    }),
    chains: z.array(z.uuid()),
    tls: z.enum(['inherit','acme','edge','none']),
    redirects: z.array(redirectRuleSchema),
    split: routeSplitSchema.nullable(),
    visibility: z.enum(['private','public']),
    enabled: z.boolean(),
    rowVersion: z.number().int().positive(),
})

// One issue is the ONLY way a refusal is reported. Same shape from zod,
// validate(), capability check and conflicts — the UI renders one list.
export const middlewareIssueSchema = z.object({
    code: z.string(),                      // MIDDLEWARE_CONTRACT_INVALID, …
    severity: z.enum(['warning','problem']),
    path: z.string(),                      // 'config.average', 'entries[2]'
    message: z.string(),
    fix: z.string().nullable(),
    definitionId: z.uuid().nullable(),
    chainId: z.uuid().nullable(),
    routeId: z.uuid().nullable(),
})

/** The one envelope every refusal returns; `stage` names the gate that stopped it. */
export const middlewareIssueListSchema = z.object({
    stage: z.enum(['kinds','conflicts','capabilities','matchers','reserved','yaml']).nullable(),
    issues: z.array(middlewareIssueSchema),
})

// ── Write inputs referenced by the procedures and by `ingressMutationSchema` ──

export const middlewareValueInputSchema = z.object({
    scope: ingressScopeSchema,
    envKind: envKindSchema.nullable().default(null),
    config: z.record(z.string(), z.unknown()),
    enforced: z.boolean().default(false),
})

export const createMiddlewareInputSchema = z.object({
    name: middlewareNameSchema,
    kind: z.string().min(1).max(64),
    kindVersion: z.number().int().positive().default(1),
    scope: ingressScopeSchema,
    description: z.string().max(2048).nullable().default(null),
    config: z.record(z.string(), z.unknown()),
    enabled: z.boolean().default(true),
    values: z.array(middlewareValueInputSchema).default([]),
})

/** `kind` and `scope` are absent on purpose: changing either is a create + delete. */
export const middlewarePatchSchema = z.object({
    name: middlewareNameSchema.optional(),
    description: z.string().max(2048).nullable().optional(),
    config: z.record(z.string(), z.unknown()).optional(),
    enabled: z.boolean().optional(),
}).refine((p) => Object.keys(p).length > 0, 'empty patch')

export const createChainInputSchema = z.object({
    name: middlewareNameSchema,
    scope: ingressScopeSchema,
    description: z.string().max(2048).nullable().default(null),
    enabled: z.boolean().default(true),
    entries: z.array(chainEntrySchema).default([]),
})

export const chainPatchSchema = z.object({
    name: middlewareNameSchema.optional(),
    description: z.string().max(2048).nullable().optional(),
    enabled: z.boolean().optional(),
}).refine((p) => Object.keys(p).length > 0, 'empty patch')

export const compiledRouteSchema = z.object({
    routerId: z.string(),
    lane: z.enum(['local','private','public']),
    rule: z.string(),
    priority: z.number().int(),
    service: z.string(),
    middlewares: z.array(z.string()),
})

export const routeStepSchema = z.object({
    position: z.number().int().nonnegative(),
    definitionId: z.uuid(),
    kind: z.string(),
    phase: z.number().int().min(0).max(5),
    summary: z.string(),
    fromNodeId: z.string(),
    enforced: z.boolean(),
    disabled: z.boolean(),
})

export const routeImpactSchema = z.object({
    hosts: z.array(z.string()),
    rule: z.string(),
    precedence: z.object({
        priority: z.number().int(),
        beats: z.array(z.string()),
        losesTo: z.array(z.string()),
    }),
    backends: z.array(z.object({ url: z.string(), weight: z.number().int() })),
    steps: z.array(routeStepSchema),
    risks: z.array(middlewareIssueSchema),
})

export const ingressChangeSetSchema = z.object({
    routes: z.array(z.object({
        routeId: z.uuid(),
        change: z.enum(['added','removed','changed']),
        fields: z.array(z.object({ path: z.string(), before: z.unknown(), after: z.unknown() })),
        impact: routeImpactSchema,
    })),
    middlewares: z.array(z.object({
        middlewareId: z.string(),
        change: z.enum(['added','removed','changed']),
        fields: z.array(z.object({ path: z.string(), before: z.unknown(), after: z.unknown() })),
    })),
    summary: z.object({
        added: z.number().int(), removed: z.number().int(),
        changed: z.number().int(), risky: z.number().int(),
    }),
})
```

### 2.3 Fleet procedures (complete)

`GET`/`list` where read-only, `POST`/`PATCH`/`PUT`/`DELETE` otherwise. Table
columns: procedure, method+path, input, output, extra errors beyond
`standardDomainErrorContracts`.

| Procedure | Method + path | Input | Output | Errors |
| --- | --- | --- | --- | --- |
| `ingressListKinds` | `GET /ingress/kinds` | `{}` | `{ items: KindInfo[] }` (§2.5) | — |
| `ingressListMiddlewares` | `GET /ingress/middlewares` | query `{ scope?, serviceId?, groupId?, includeGenerated?: boolean }` | `{ items: Array<Definition & { usage: number; values: MiddlewareValue[] }> }` | — |
| `ingressCreateMiddleware` | `POST /ingress/middlewares` | `createMiddlewareInputSchema` | `middlewareDefinitionSchema` | `MIDDLEWARE_KIND_UNKNOWN` 422, `MIDDLEWARE_CONTRACT_INVALID` 422, `MIDDLEWARE_UNSUPPORTED` 422, `MIDDLEWARE_VERSION_UNSUPPORTED` 422 |
| `ingressUpdateMiddleware` | `PATCH /ingress/middlewares/{id}` | `{ rowVersion, patch: { name?, description?, config?, enabled? } }` | `middlewareDefinitionSchema` | `CONFLICT` 409 on rowVersion, `MIDDLEWARE_CONTRACT_INVALID`, `MIDDLEWARE_UNSUPPORTED`; **`kind` in patch is a validation error**, never applied |
| `ingressDeleteMiddleware` | `DELETE /ingress/middlewares/{id}` | query `{ force?: boolean }` | `{ deleted: boolean; affectedChains: uuid[] }` | `MIDDLEWARE_IN_USE` 409 with `affectedChains`; `force` disables instead of deleting and returns `deleted:false` |
| `ingressSetMiddlewareValue` | `POST /ingress/middlewares/{id}/values` | `{ scope, envKind: envKind\|null, config, enforced }` | `middlewareValueSchema` | `MIDDLEWARE_CONTRACT_INVALID` 422 (merged value, not the delta), `FORBIDDEN` 403 when an ancestor enforced a different value |
| `ingressResetMiddlewareValue` | `DELETE /ingress/middlewares/{id}/values/{valueId}` | `{}` | `{ deleted: boolean }` | `FORBIDDEN` 403 when the row is `enforced` |
| `ingressListChains` | `GET /ingress/chains` | query `{ scope?, serviceId?, groupId? }` | `{ items: Array<Chain & { usage: number }> }` | — |
| `ingressCreateChain` | `POST /ingress/chains` | `{ name, scope, description?, entries?: ChainEntryInput[] }` | `middlewareChainSchema` | `CHAIN_ORDER_INVALID` 422, `MIDDLEWARE_KIND_UNKNOWN` 422 |
| `ingressUpdateChain` | `PATCH /ingress/chains/{id}` | `{ rowVersion, patch: { name?, description?, enabled? } }` | `middlewareChainSchema` | `CONFLICT` 409; scope change refused with `VALIDATION` |
| `ingressSetChainEntries` | `PUT /ingress/chains/{id}/entries` | `{ rowVersion, entries: ChainEntryInput[] }` (order is position, A3) | `middlewareChainSchema` | `CONFLICT` 409, `CHAIN_ORDER_INVALID` 422, `MIDDLEWARE_KIND_UNKNOWN` 422 |
| `ingressDeleteChain` | `DELETE /ingress/chains/{id}` | `{}` | `{ deleted: boolean; affectedRoutes: uuid[] }` | `CONFLICT` 409 `MIDDLEWARE_IN_USE` shape with `affectedRoutes` |
| `ingressEffectiveChain` | `GET /ingress/chains/effective` | query `{ serviceId, envKind }` | `{ steps: RouteStep[]; locked: boolean; enforcedBy: string \| null }` | — |
| `ingressListRoutes` | `GET /ingress/routes` | query `{ serviceId?, envKind, source? }` | `{ items: Array<Route & { compiled: CompiledRoute[] }> }` | — |
| `ingressCreateRoute` | `POST /ingress/routes` | create input (§2.4) | `ingressRouteSchema` | `FORBIDDEN` for generated rows, `ROUTE_MATCHER_CONFLICT` 422, `RESERVED_PATH_CLAIMED` 422, `RESERVED_HOST_CLAIMED` 422, `INGRESS_VALIDATION_FAILED` 422 |
| `ingressUpdateRoute` | `PATCH /ingress/routes/{id}` | `{ rowVersion, patch }` | `ingressRouteSchema` | same + `CONFLICT` 409; generated row → `CONFLICT` with `source` and the edit target |
| `ingressDeleteRoute` | `DELETE /ingress/routes/{id}` | `{}` | `{ deleted: boolean }` | generated row → `CONFLICT` |
| `ingressPreview` | `POST /ingress/preview` | `{ envKind, mutations: IngressMutation[] }` | `ingressChangeSetSchema` | the same refusals the mutations would raise; 422 carries the issue list, never a partial result |
| `ingressExplain` | `POST /ingress/explain` | `{ routeId, envKind, sample: { host, path, method, headers } }` | `{ matched: boolean; routeId, rule, priority, impact, steps }` | `NOT_FOUND` 404 when the sample matches nothing |
| `ingressGetCompiled` | `GET /ingress/compiled` | query `{ envKind }` | `{ envKind, hash, content, snapshotId }` | `NOT_FOUND` 404 before the first publish |
| `ingressPublish` | `POST /ingress/publish` | `{ envKind, reason }` | `{ snapshotId, hash, createdAt, noop: boolean }` | `INGRESS_VALIDATION_FAILED` 422 with issues, `INGRESS_PUBLISH_IN_PROGRESS` 409 |
| `ingressRollback` | `POST /ingress/rollback` | `{ snapshotId, reason }` | `{ snapshotId, hash, createdAt, restoredFrom }` | `INGRESS_ROLLBACK_UNKNOWN` 404, `INGRESS_VALIDATION_FAILED` 422 |
| `ingressListSnapshots` | `GET /ingress/snapshots` | query `{ envKind?, limit?: number }` | `{ items: Array<{ id, envKind, hash, reason, actor, source, active, createdAt }> }` | — |

Two shapes are shared by `ingressCreateRoute` and `ingressUpdateRoute`:

```ts
export const ingressRouteInputSchema = z.object({
    name: z.string().min(1).max(63).regex(/^[a-z0-9][a-z0-9-]*$/),
    serviceId: z.uuid(),
    matcher: routeMatcherSchema,
    priority: z.number().int().min(1).nullable().default(null),
    target: z.object({
        serviceId: z.uuid(),
        port: z.number().int().min(1).max(65535),
        protocol: z.enum(['http','https']).default('http'),
    }),
    chains: z.array(z.uuid()).default([]),
    tls: z.enum(['inherit','acme','edge','none']).default('inherit'),
    redirects: z.array(redirectRuleSchema).max(2).default([]),
    split: routeSplitSchema.nullable().default(null),
    visibility: z.enum(['private','public']),
})

export const ingressMutationSchema = z.discriminatedUnion('op', [
    z.object({ op: z.literal('createMiddleware'), input: createMiddlewareInputSchema }),
    z.object({ op: z.literal('updateMiddleware'), id: z.uuid(), rowVersion: z.number().int(), patch: middlewarePatchSchema }),
    z.object({ op: z.literal('deleteMiddleware'), id: z.uuid(), force: z.boolean().default(false) }),
    z.object({ op: z.literal('setMiddlewareValue'), id: z.uuid(), input: middlewareValueInputSchema }),
    z.object({ op: z.literal('resetMiddlewareValue'), id: z.uuid(), valueId: z.uuid() }),
    z.object({ op: z.literal('createChain'), input: createChainInputSchema }),
    z.object({ op: z.literal('updateChain'), id: z.uuid(), rowVersion: z.number().int(), patch: chainPatchSchema }),
    z.object({ op: z.literal('setChainEntries'), id: z.uuid(), rowVersion: z.number().int(), entries: z.array(chainEntrySchema) }),
    z.object({ op: z.literal('deleteChain'), id: z.uuid() }),
    z.object({ op: z.literal('createRoute'), input: ingressRouteInputSchema }),
    z.object({ op: z.literal('updateRoute'), id: z.uuid(), rowVersion: z.number().int(), patch: ingressRouteInputSchema.partial() }),
    z.object({ op: z.literal('deleteRoute'), id: z.uuid() }),
])
```

`ingressPreview` is a **database dry run**: open one transaction, apply the
mutations in order, `SAVEPOINT` per mutation so the first failure is reported with
its own issue, compile, then always `ROLLBACK`. That makes preview and save share
one code path, so "the preview said it was fine" cannot diverge from the save.

### 2.4 Project-tier procedures

The project tier owns `service_domain_mappings` (`packages/schema/src/global/project/domain.ts:157`)
and the settings tables; it must not read ingress tables except the one declared
shared reader (`ingress_routes`).

| Procedure | Method + path | Input | Output | Errors |
| --- | --- | --- | --- | --- |
| `listServiceIngressSources` | `GET /services/{serviceId}/ingress-sources` | `{}` | `{ items: Array<{ host, basePath, isPrimary, sslEnabled, source: 'mapping', sourceRef }>; lineage: { nodeIds: string[]; groupIds: uuid[] } }` | `NOT_FOUND` 404 |
| `updateServiceRouting` | `PATCH /services/{serviceId}/routing` | `{ nodeId: string, envKind: envKind\|null, chains: uuid[], values: Record<string, Record<string, unknown>>, enforced?: boolean }` | `{ nodeId, chains, values, enforced }` | `VALIDATION` 422, `CHAIN_ORDER_INVALID` 422, `MIDDLEWARE_KIND_UNKNOWN` 422, `FORBIDDEN` when an ancestor enforces the key |

`updateServiceRouting` writes `service_settings` when `nodeId` is the service's own
node and `group_settings` when it is a group (`service-settings.ts:25` exists
precisely because a service value cannot live in `group_settings`). It validates
the chain ids through the fleet port — it never validates a chain body, because
that is fleet's table and fleet's rule.

### 2.5 Per-lane kind availability (`ingressListKinds`)

```ts
const laneAvailabilitySchema = z.object({
    available: z.boolean(),
    issues: z.array(z.object({
        code: z.string(),              // MIDDLEWARE_UNSUPPORTED, MIDDLEWARE_TLS_REQUIRED, …
        severity: z.enum(['warning','problem']),
        message: z.string(),
    })),
})

export const kindInfoSchema = z.object({
    id: z.string(),
    version: z.number().int(),
    label: z.string(),
    description: z.string(),
    attach: z.enum(['middleware','service']),
    phase: z.number().int().min(0).max(5),
    /** JSON Schema generated from the kind's zod schema; the form renders this. */
    configSchema: z.record(z.string(), z.unknown()),
    requirements: z.object({
        traefik: z.string().nullable(),
        tls: z.boolean().nullable(),
        egress: z.enum(['mesh','any']).nullable(),
        perTaskState: z.boolean(),
        secret: z.boolean(),
    }),
    source: z.enum(['builtin','extension']),
    provider: z.string().nullable(),
    /** One entry per enabled lane + one for a lane that is off (available:false). */
    lanes: z.record(z.enum(['local','private','public']), laneAvailabilitySchema),
    /** True when at least one enabled lane is available; the picker disables the rest. */
    usable: z.boolean(),
})
```

The lane keys come from `lanesForVisibility` / `IngressLanes`
(`@deployer/contracts-entities/entities/ingress`), and the facts from
`CapabilityFacts` (doc 22 §3) — `tls` from `EdgeProviderRegistry.ingressPlan(...).tls`,
`ingressTasks` from the supervisor's replica count. The UI never computes
`available`; it renders it (doc 22b §4.4).

### 2.6 Error catalogue

| Code | Status | Payload | Raised by |
| --- | --- | --- | --- |
| `MIDDLEWARE_KIND_UNKNOWN` | 422 | `middlewareIssueListSchema` | create/update/setEntries/preview |
| `MIDDLEWARE_CONTRACT_INVALID` | 422 | issues (zod paths) | definition write, value merge, publish |
| `MIDDLEWARE_VERSION_UNSUPPORTED` | 422 | `{ kind, kindVersion, supported: number[] }` | definition read/compile |
| `MIDDLEWARE_UNSUPPORTED` | 422 | issues with the failing `Requirement` | write and compile per lane |
| `MIDDLEWARE_IN_USE` | 409 | `{ chains: uuid[], routes: uuid[] }` | delete definition/chain |
| `CHAIN_ORDER_INVALID` | 422 | issues (`path: 'entries[i]'`) | setEntries, routing write |
| `ROUTE_MATCHER_CONFLICT` | 422 | `{ routeIds: uuid[], key: string }` | route write, publish |
| `RESERVED_PATH_CLAIMED` | 422 | `{ path, claimedBy }` | route write |
| `RESERVED_HOST_CLAIMED` | 422 | `{ host, reservedBy }` | route write |
| `INGRESS_VALIDATION_FAILED` | 422 | issues + `stage` (`kinds\|conflicts\|capabilities\|matchers\|reserved\|yaml`) | publish, rollback, preview |
| `INGRESS_PUBLISH_IN_PROGRESS` | 409 | `{ envKind }` | publish when the advisory lock is held |
| `INGRESS_ROLLBACK_UNKNOWN` | 404 | `{ snapshotId }` | rollback |

`RESERVED_HOST_CLAIMED` is added to doc 22 §8's list because
`isReservedHost`/`isReservedLabel` (`platform-ingress/services/reserved-hosts/reserved-hosts.ts`)
already exist and the write path must name the check it hit.

### 2.7 The polling endpoint stays outside oRPC

`TRAEFIK_CONFIG_PATH = 'internal/ingress/traefik-config'`
(`traefik-ingress-config.controller.ts`) keeps its derived-token auth and gains one
behaviour change: it returns `select content from ingress_config_snapshots where active and env_kind = $1`,
never an ad-hoc build. A poll can therefore never observe a candidate that did not
pass validation (doc 22 invariant 7).

---

## 3. The resolver

Module `apps/api/tier/fleet/src/modules/ingress/resolve/` (planned) — pure functions plus
one repository read. Input is a `TreeSnapshot`, so the resolver has no I/O:

```ts
type ResolverInput = {
    /** root → leaf; the last element is the route's own node. */
    lineage: readonly { nodeId: string; groupId: string | null; serviceId: string | null }[]
    envKind: EnvKind
    definitions: ReadonlyMap<string, DefinitionRow>
    values: readonly ValueRow[]
    chains: ReadonlyMap<string, ChainRow>
    entriesByChain: ReadonlyMap<string, readonly EntryRow[]>
    /** routing.chains from group_settings/service_settings, nearest last. */
    chainRefs: readonly { nodeId: string; chainIds: readonly string[]; mode: 'append' | 'override'; enforced: boolean }[]
    routeChainIds: readonly string[]
}
```

### 3.1 Value resolution for one definition on one route

Mirrors `effectiveValue` (`apps/dashboard/src/domains/tree/routing-policy/policy.ts:468`) and
`mergeValues` (`tree/settings-previews/settings.ts:74`): same vocabulary, same merge, so the
dashboard's own tree preview and the compiled document cannot disagree.

```
resolveConfig(definition, route, envKind) -> { config, fromNodeId, enforced }

  layers = []

  # 1. chain-entry override of the NEAREST entry naming this definition
  entry = nearestEntryFor(definition.id)          # by resolved position; see 3.2
  if entry?.overrides is non-empty:
      layers.push({ nodeId: entry.nodeId, config: entry.overrides, enforced: false, origin: 'chain-entry' })

  # 2. enforced value rows first (highest level wins outright, doc 22 §2.5 step 6)
  enforcedRows = values
      .filter(v => v.definitionId === definition.id && v.envKind === envKind && v.enforced)
      .filter(v => v.scope is an ancestor-or-self of the definition's nearest scope)
      .sort(outermost -> innermost)
  if enforcedRows.length > 0:
      base = mergeAll(enforcedRows.map(r => r.config))
      # 3. non-enforced rows may only ADD keys; they cannot remove an enforced key
      for row in rowsFor(envKind) then rowsFor(null), outermost -> innermost:
          base = mergeValues(base, withoutKeys(row.config, keyof(base from enforcedRows)))
      return { config: mergeValues(base, definition.config), enforced: true,
               fromNodeId: enforcedRows.at(-1).nodeId }

  # 4. env-kind rows, nearest scope first, merged over
  for row in sort(rowsFor(envKind), innermost -> outermost):
      layers.push({ nodeId: row.nodeId, config: row.config, origin: 'value' })

  # 5. null-env rows, nearest scope first
  for row in sort(rowsFor(null), innermost -> outermost):
      layers.push({ nodeId: row.nodeId, config: row.config, origin: 'value' })

  # 6. the definition's base config, then the kind schema's defaults
  layers.push({ nodeId: definition.nodeId, config: definition.config, origin: 'base' })

  merged = {}
  for layer in reverse(layers):            # outermost first, nearest overrides
      merged = mergeValues(merged, layer.config)

  return { config: merged, enforced: false, fromNodeId: nearestNodeWithAValue }
```

Normative details:

- **Merge is deep for plain objects, replace for arrays and scalars.** That is
  what `mergeValues` already does (a staging `{ average }` keeps production's
  `burst`, doc 22 §2.5).
- **"Nearest scope first" means the loop is inner→outer when reading and the merge
  is applied outer→inner.** Written once in `resolveConfig`; the UI calls
  `ingressEffectiveChain`, never its own copy.
- **The definition's own scope bounds where values may live.** A `global`
  definition accepts values at any scope; a `group` definition accepts values on
  it or its descendants; a `service` definition accepts only that service's row.
  A row outside the bound is ignored with an issue, never silently merged.
- **A disabled definition referenced by an enabled chain is a `problem`** (doc 22b
  U2), not a skip. A disabled *entry* is a skip with `disabled: true` (U1).

### 3.2 Chain resolution

```
resolveChain(route, input) -> ResolvedChain

  refs = []
  # routing.chains from each level, root → leaf
  for level in input.chainRefs (outermost first):
      if level.mode === 'append': refs.push(...level.chainIds)
      else: refs = [...level.chainIds]      # 'override' replaces what came before
  refs.push(...route.chainIds)              # the route always appends last

  candidates = []
  for chainId in refs:
      chain = input.chains.get(chainId)
      if chain === undefined or !chain.enabled: continue
      for entry in sort(input.entriesByChain.get(chainId), by position):
          if !entry.overridesIsVisibleAt(route.envKind): continue   # values resolve later
          candidates.push({ entry, nodeId: chain.nodeId, chainId })

  # dedupe by definition, FIRST position wins, nearest entry's overrides win
  seen = new Map<definitionId, candidate>()
  for c in candidates:
      existing = seen.get(c.entry.definitionId)
      if existing === undefined: seen.set(c.entry.definitionId, c)
      else: existing.entry.overrides = mergeValues(existing.entry.overrides, c.entry.overrides)
            # position does NOT move — doc 22 §2.5, "append-only makes adding safe"

  steps = [...seen.values()] in insertion order
  return { steps, locked: input.chainRefs.some(r => r.enforced), enforcedBy: lastEnforcingNode }
```

Why first-position, nearest-overrides: with "nearest wins" a group-level
`rateLimit` would silently drop the root's `ipAllowList` from every service below
it (doc 22 §2.5). Position stability is the property that makes adding safe; the
only destructive operation is an explicit `override`, which the policy engine
already refuses under an enforced ancestor (`validateWrite`, `tree/settings-previews/settings.ts:212`).

Rules the resolver enforces, in order:

0. **Reference scope containment** (§1.5.8): a chain may only name a definition
   whose scope is an ancestor-or-self of the chain's scope. A violation is
   `CHAIN_ORDER_INVALID` at write time, so the resolver can assume it holds.
1. `mode = 'override'` under any ancestor `enforced` chain → refused
   (`CHAIN_ORDER_INVALID`), the same shape `validateWrite` blocks today.
2. A chain may not reference a chain: `chains` only appear in `chainRefs` and
   `route.chainIds`, never inside `middleware_chain_entries`. Nesting would create a
   second order authority; the compiler inlines and `CHAINS` are flat.
3. A definition repeated across levels keeps its first position and the union of
   overrides (`mergeValues`, nearest wins per key).
4. The route's own chain ids always come last, so a route-specific middleware can
   never jump ahead of an inherited security definition.

### 3.3 How a definition edit propagates

There is no projection table and no invalidation job. A definition edit is visible
on the next compile because:

- every router references a middleware id derived from the definition id (§4.4);
- the compiler re-reads definitions, values, chains and entries for the candidate
  set on every compile;
- the publish pipeline is the only writer of `ingress_config_snapshots`, so a
  definition edit changes nothing Traefik serves until `ingressPublish`.

Consequences that must be implemented, not hoped for:

- `row_version` on definitions and chains means a PATCH built from a stale read
  returns `CONFLICT` 409 instead of overwriting a concurrent edit.
- `ingressPreview` reports the definition edit as a `middlewares[].change` plus the
  affected `routes[].fields` (`'chains[2].config.average'`), so the operator sees
  "3 routes lose their rate limit" before saving.
- A definition delete that would strand a chain entry is refused by the FK
  (`ON DELETE RESTRICT`, A6) and mapped to `MIDDLEWARE_IN_USE` with the chain ids.

### 3.4 Where per-environment overrides are stored and evaluated

| What changes per env | Stored in | Evaluated |
| --- | --- | --- |
| a definition's values | `middleware_values.env_kind` (null = all) | `resolveConfig` §3.1 |
| a chain reference at a level | `group_settings`/`service_settings` `routing.chains` rows with `env_kind` | `resolveChain` §3.2 |
| a chain's entries | `middleware_chain_entries` (no env column) | **not** per-env by design |
| a route | `ingress_routes` (no env column; the route's env comes from `source_ref`) | compile input |

A chain's *entries* are deliberately not per-env: the same order must apply in
every environment or "staging proves nothing". Only values and references vary.

---

## 4. The compiler

The compiler is a pure module under
`apps/api/shared/src/core/modules/platform-ingress/services/`:
values in, `LaneTraefikConfig` out, no Effect, no DB, no env.

### 4.1 Signature

```ts
export type CompileInput = {
    lanes: IngressLanes
    domains: LaneDomains
    tlsResolver: string
    publicAcme: boolean
    routes: readonly CompiledRouteInput[]
    /** key → backend URL, already resolved from deployments/registry. */
    services: Readonly<Record<string, string>>
}

export type CompiledRouteInput = {
    name: string
    labels: readonly string[]
    publicHosts?: readonly string[]
    publicHostOnly?: boolean
    visibility: RouteVisibility
    service: string                              // router target (may be the weighted name)
    weighted?: { members: readonly { service: string; weight: number }[] }
    middlewareIds: readonly string[]             // redirects first, then chains (§4.3)
    ruleSuffix?: string
    publicRuleSuffix?: string
    priority: number
}

export type CompileResult =
    | { ok: true; config: LaneTraefikConfig; rendered: RenderedIndex }
    | { ok: false; issues: readonly CompileIssue[] }
```

`buildLaneTraefikConfig` stays the single lane authority (doc 22 invariant 2). The
only change to it is the service-value union and weighted emission (§4.6). The
compiler calls it; it does not reimplement lanes, host generation or TLS selection.

### 4.2 Rendering order for one document

```
for kind in KINDS:                       # registry construction, once
    assert kind.render is pure and key ∈ TRAEFIK_V3_6_KEYS

# 1. resolve + render definitions once per (definitionId, envKind) actually used
renderMap = {}
for route in routes:
    chain = resolveChain(route)                                  # §3.2
    for step in chain.steps:
        key = (step.definitionId, step.envKind ?? 'default')
        if key in renderMap: continue
        cfg = resolveConfig(step.definition, route, step.envKind)  # §3.1
        issues += kind.validate(cfg, KindContext{ chain, definition })
        renderMap[key] = kind.render(cfg, RenderContext{ lanes, facts })

# 2. render chains: one Traefik `chain` per (chainId, envKey) used
for chainUsage in chainUsages:
    middlewares = entries.filter(enabled).map(e => middlewareId(e.definitionId, envKey))
    renderMap[`chain-${short(chainUsage.chainId)}${envSuffix}`] = { chain: { middlewares } }

# 3. per route: redirects first, then the chain refs in route order
router.middlewares = [
    ...route.redirects.map(r => renderRedirect(r)),   # phase 0, ahead of every definition
    ...route.chainIds.map(id => chainId(id, envKey)),
]

# 4. matcher and conflict checks over the whole candidate set
key = (sorted(hosts), pathPrefix, sorted(methods), sorted(headers))
if two enabled routes on one lane share key and priority: ROUTE_MATCHER_CONFLICT

# 5. capability check per (kind, lane) using CapabilityFacts
# 6. reserved host/path check via reservedHosts / conflictsWithReservedPath
# 7. buildLaneTraefikConfig({ lanes, domains, routes: laneRoutes, services, middlewares, … })
# 8. canonical JSON + hash (§4.5)
```

Ordering rules, normative:

- **No sorting by kind, phase or name, ever.** Phase is validation advice only
  (doc 22 invariant 1). The array order from the resolver is the order Traefik
  applies.
- Within one route the sequence is: redirects (phase 0, router-level) → the route's
  chain refs in declared order → the PUBLIC-only additions (`publicMiddlewares`).
- The `middlewares` map is emitted after routers so its key order is stable, and
  `Object.keys` order is the render insertion order, not a second sort.

### 4.3 Names

| Object | Formula | Example |
| --- | --- | --- |
| middleware | `mw-<definitionId hex no dashes, 12>-<kind>` (A2) | `mw-0a1b2c3d4e5f-rateLimit` |
| middleware, env-disambiguated | above + `-<envKind>` (A4) | `mw-0a1b2c3d4e5f-rateLimit-staging` |
| chain | `chain-<chainId hex, 12>`; add `-<envKind>` when the chain is reached from ≥2 envKinds, because its member ids then differ | `chain-9f8e7d6c5b4a-staging` |
| router | `<route.name>-<lane>` (unchanged, `lane-traefik-config.ts:184`) | `shop-public` |
| service | `route.service` (unchanged) or the weighted name | `shop-svc` |

The compiler asserts every rendered id is unique across the document; a collision
is `INGRESS_VALIDATION_FAILED` at stage `kinds`, not a silently merged object.

### 4.4 Snapshot hashing

`packages/shared-utils/src/canonical-json.ts`:

```ts
export function canonicalJson(value: unknown): string
// - objects: keys sorted with a plain codepoint sort, recursively
// - arrays: order preserved
// - numbers: JSON.stringify semantics (no -0, no NaN — the kinds never emit them)
// - `undefined` object values dropped (a Traefik object never contains one)

export function snapshotHash(envKind: EnvKind, config: LaneTraefikConfig): string
// sha256(utf8(`${envKind}\n${canonicalJson(config)}`)) as lowercase hex
```

`envKind` is inside the hash so two environments that compile to the same object
still produce two snapshots (they are two publishes), while a repeated publish of
the same environment is `noop: true` — the existing row is returned and nothing is
written. That is the idempotency doc 22 §8 promises, and it is why
`unique(hash)` is safe.

### 4.5 Capability facts and per-lane refusals

```ts
export type CapabilityFacts = {
    traefikVersion: string                 // parsed from DEPLOYER_TRAEFIK_IMAGE
    tls: 'edge' | 'acme' | 'none'          // EdgeProviderRegistry.ingressPlan(lanes).tls
    lane: 'local' | 'private' | 'public'
    ingressTasks: number                   // node-local ⇒ one per node
    canDial: (address: string) => boolean
    secretsAvailable: boolean
}
```

Checked once per `(kind, lane)`, not once per kind: a route exists once per
visible lane, so the same `headers` kind can be available on `public` and refused
on `local` when `tls: 'none'`. The refusal messages are the ones in doc 22 §3.2,
verbatim, because 22b §4.4 shows them in the picker.

### 4.6 The `weighted` widening (exact diff)

`lane-traefik-config.ts:105-113` currently types every service as
`{ loadBalancer: { servers: { url: string }[] } }`. Replace with:

```ts
export type TraefikService =
    | { loadBalancer: { servers: { url: string }[] } }
    | { weighted: { services: { name: string; weight: number }[] } }

export type LaneTraefikConfig = {
    http: {
        routers: Record<string, TraefikRouter>
        services: Record<string, TraefikService>
        middlewares?: Record<string, unknown>
    }
}
```

and in `buildLaneTraefikConfig`:

```ts
// in the router loop, before appending to `referenced`
if (route.weighted !== undefined) {
    for (const member of route.weighted.members) referenced.add(member.service)
}

// service emission
for (const name of [...referenced].sort()) {
    const weighted = weightedByService.get(name)     // route.service → weighted members
    if (weighted !== undefined) {
        services[name] = { weighted: { services: weighted.map(m => ({ name: m.service, weight: m.weight })) } }
        continue
    }
    const url = input.services[name]
    if (url !== undefined) services[name] = { loadBalancer: { servers: [{ url }] } }
}
```

`weightedByService` is built from `route.service → route.weighted.members` over
`LaneRoute`s; two routes that share one weighted service share the same members
and the compiler refuses a disagreement. A weighted member with no URL in
`input.services` is `INGRESS_VALIDATION_FAILED` (stage `kinds`), never a
`weighted` service pointing at a name Traefik will 404.

`ServiceBuilder.weighted` and `WeightedConfig` already exist
(`traefik/config-builder/builders/service-builder.ts:48-56`); the compiler emits the
object directly and the builder stays a low-level helper (doc 22 §11).

---

## 5. Migration, phase by phase

Each phase ships with a rollback that needs no recompile. The ingress never stops
serving: the poll endpoint keeps returning the last active snapshot.

### P0 — freeze the compiler surface (no behaviour change)

Do:
1. Extract `renderChain(route)` from the inline array concatenation at
   `lane-traefik-config.ts:167-170`; platform routes (`toLaneRoute`,
   `STRIP_PREFIX`, `SETUP_REDIRECT_MIDDLEWARE` in
   `traefik-ingress-config.service.ts:69-140`) call it with their current three
   middlewares.
2. Add the platform-ingress compiler (using `packages/shared-utils/src/canonical-json.ts`) with no callers.
3. Golden snapshots of today's output for one fixture per lane.

Exit: byte-identical YAML for every lane; `lane-traefik-config.golden.spec.ts` green.
Rollback: revert the commit; nothing in the DB changed.

### P1 — tables, registry, definitions, read-only UI

Do:
1. Ship migration `0066` (§1.2), the Drizzle files and the ownership entries.
2. Ship the 22 kinds (`kinds/`) with `render`, `validate`, `requirements`,
   `phase`. `ipWhiteList`, `ipv6Subnet`-less legacy shapes and `forceSlash` are
   not kinds (`22a` §5-§6).
3. Backfill, in one migration-adjacent script `ingress-backfill.ts`:

```sql
INSERT INTO middleware_definitions (name, kind, kind_version, scope_kind, group_id, service_id, owner, description, config, enabled)
SELECT
    m.name,
    CASE m.type
        WHEN 'ratelimit'   THEN 'rateLimit'
        WHEN 'auth'        THEN 'basicAuth'
        WHEN 'compression' THEN 'compress'
        WHEN 'headers'     THEN 'headers'
        WHEN 'redirect'    THEN 'redirectScheme'
    END,
    1,
    CASE WHEN m.is_global THEN 'global' ELSE 'service' END,
    NULL,
    CASE WHEN m.is_global THEN NULL ELSE m.service_id END,
    'generated',
    m.description,
    m.config,
    COALESCE(m.is_active, true)
FROM traefik_middlewares m
WHERE m.type <> 'custom';                       -- custom rows are REPORTED, never guessed

-- Report instead of migrating: SELECT id, name, config FROM traefik_middlewares WHERE type = 'custom';
```

   Deduplicate by normalised `(scope, name)` before the insert; a duplicate is
   reported with both ids and the newer row wins, because the partial unique index
   will refuse the second one (this is the same NULL-distinct defect the legacy
   index had).
4. Seed the three library presets as chains with the *exact current order*
   (`traefik/services/traefik-middleware-library.service.ts`):
   `getApiChain` = `rateLimit → cors → compress → headers`;
   `getWebAppChain` = `redirectScheme → redirectRegex? → headers → compress`;
   `getAdminChain` = `ipAllowList → basicAuth → rateLimit → headers`.
   The `?` entries are conditional on options; seed only the unconditional prefix
   plus each conditional entry the operator's fixture actually enables. Preserve
   array order, never kind or phase order.
5. `TraefikIngressConfigService` prefers a chain when a route has one, falls back
   to the legacy `middlewares[]`.
6. Read-only Networking tab: list definitions, chains, effective chain.

Exit: every legacy row is either a definition or in the report; the three presets
compile to the same names+order; `table-ownership.spec.ts` passes.
Rollback: drop the six tables; the compiler's fallback path already serves the
legacy shape, so no route is lost.

### P2 — routes, values, publish, snapshots

Do:
1. Backfill `ingress_routes` from `traefik_domain_routes` joined to
   `traefik_service_configs` and `service_domain_mappings`: split `hostRule` with
   `extractHostFromRule` (`domain-routing.service.ts:153`), `pathRule` to
   `matcher.pathPrefix`, `middleware` JSON read once into `chains` when it is an
   array of chain ids, else reported.
2. `IngressRouteWriter` becomes the only writer of routes. `syncServiceRoutes`
   calls it through the fleet port instead of writing `traefik_domain_routes`.
   `existingByHost` semantics are preserved: a host change disables the old row and
   inserts a new one; no rename path is added.
3. Values, capability checks, the validation gate, the publish pipeline, snapshot
   rows, `ingressPreview`, `ingressExplain`.
4. The poll endpoint switches to the active snapshot (§2.7).
5. The publisher keeps `<file>.prev` before the rename
   (`managed-ingress-config-publisher.service.ts:63-72`), and restores it when the
   new file fails the parse check.

Exit: for every mapping, `ingressPreview` → `ingressPublish` → `GET
/internal/ingress/traefik-config` round-trips to the same hash; the route-level
diff names only changed fields.
Rollback: flip the poll endpoint back to the in-process build (one flag,
`INGRESS_SNAPSHOT_READS=false`) and leave the new tables populated; `traefik_domain_routes`
is still written by the old path until P3 deletes it.

### P3 — settings integration, legacy removal

Do:
1. `routing.middlewares` (`tree/schema/default-schema.ts:107-116`) becomes
   `routing.chains` (list, merge) and `routing.middleware.values.<name>` (map).
2. Dashboard stops offering the static six ids; it offers the real library narrowed
   by `tree/routing-policy/policy.ts`.
3. `validateWrite` refuses `override` under an enforced chain.
4. Stop dual-writing `traefik_middlewares`; delete the inline maps from
   `traefik-ingress-config.service.ts`, the three presets from
   `traefik-middleware-library.service.ts`, and the legacy `type` vocabulary in
   `middleware-builder.ts` (`ipWhiteList()` and `stripPrefixWithSlash()` go with
   it). `MiddlewareBuilder` stays as a helper.

Exit: no code path reads or writes `traefik_middlewares` or
`traefik_domain_routes`; `rg traefik_middlewares apps packages` returns only the
schema and the migration.
Rollback: the tables still exist and still hold the P1/P2 backfill, so
re-enabling dual-write is a flag; settings keys keep both spellings readable for
one release (`routing.middlewares` read as `routing.chains`, mapping static ids to
seeded chain ids).

### P4 — extension seam

`MiddlewareKindRegistry.register(kind, 'extension')` + `kinds/traefik-v3.6.keys.ts` (planned)
allow-list; unknown key refused at `register()`. No marketplace, no install
(doc 22 §3.3). Exit: a test registers a kind with an off-list key and gets a
registration error, not a publish error.

### P5 — fixture page removal

The fixture-backed Network surfaces (`apps/dashboard/src/app/(app)/network/*`,
`apps/dashboard/src/domains/network/*`) keep their real parts (domains, providers,
tunnels, DNS) and lose only what pretends: the certificates page's sample rows
(`apps/dashboard/src/app/(app)/network/certificates/page.tsx:29`) and any empty-state that claims "no routes"
without calling `ingressListRoutes`. The new Networking tab
(`services/[serviceId]/networking`) is the single route/chain surface. Exit: no
`sample data` comment survives under `network/`; each page's loader calls a real
procedure or renders a degraded state from doc 22b §7.

---

## 6. Test matrix

### 6.1 Golden rendered documents (pure, no cluster)

Every new test file in §6.1–§6.2 is planned; only the rows marked `(extend)` point
at an existing spec (`platform-ingress/services/__tests__/` holds only `platform-names.spec.ts`).

| Test file | Asserts |
| --- | --- |
| `platform-ingress/services/__tests__/lane-traefik-config.golden.spec.ts` | P0: today's fixture × lane is byte-identical; and each new kind × lane snapshots YAML |
| `platform-ingress/services/__tests__/ingress-compiler.golden.spec.ts` | one document containing all 22 kinds; router order, `middlewares` order, ids, and `weighted` widening |
| `platform-ingress/services/__tests__/canonical-json.spec.ts` | key sorting, array order, `-0`, nested objects; `snapshotHash` stable across key permutations |
| `traefik/config-builder/builders/__tests__/traefik-config-builder-integration.spec.ts` (extend) | `load → build → compile` round-trip for a chain with every built-in kind |
| `fleet/src/modules/ingress/kinds/__tests__/kinds.spec.ts` | every kind: valid config → exact Traefik JSON (defaults omitted); every refusal from 22a §8.2 returns its issue code |
| `.../kinds/__tests__/capabilities.spec.ts` | `tls:'none'` refuses HSTS and scheme redirect; `tls:'edge'` refuses the redundant redirect; `perTaskState` warns at `ingressTasks>1`; unknown minor refuses a gated kind |

### 6.2 Conflicts and refusals (pure)

| Test file | Asserts |
| --- | --- |
| `.../resolve/__tests__/resolve-chain.spec.ts` | root+group+service+route table; first position wins; overrides merge per key; `override` under enforced is refused; route appends last; disabled definition referenced by enabled chain is a `problem`; disabled entry is a skip |
| `.../resolve/__tests__/resolve-values.spec.ts` | env row over null row over base; deep merge; enforced key cannot be removed below; a value outside the definition's scope is reported, not merged |
| `.../kinds/__tests__/conflicts.spec.ts` | every error pair and every warning pair from doc 22 §4.3 |
| `.../compile/__tests__/matchers.spec.ts` | equal matcher + equal priority refused; path/method/header differentiators produce the documented priorities; reserved host and reserved path refused with the source named |
| `.../compile/__tests__/ids.spec.ts` | `mw-` id stability across renames and reorders; env suffix appears only at ≥2 envKinds (A4); collision assertion |

### 6.3 Snapshot, rollback, publish (integration, SQLite in specs, Postgres in CI)

| Test | Asserts |
| --- | --- |
| `managed-ingress-config-publisher.service.spec.ts` (extend) | a candidate with one unknown kind publishes nothing; `GET /internal/ingress/traefik-config` returns the previous document; the file is unchanged |
| `ingress-publish.spec.ts` | valid publish writes one `active` row; re-publish is `noop:true` and writes nothing (unique hash); the previous row is `active=false` in the same transaction |
| `ingress-rollback.spec.ts` | rollback to snapshot N produces a document whose hash equals snapshot N's `hash`; `restored_from` is set; an unknown id is `INGRESS_ROLLBACK_UNKNOWN` 404; a snapshot the current registry would refuse is refused (rollback is a forward publish) |
| `ingress-preview.spec.ts` | a value-only change yields `fields` containing only `config.average`; preview writes no row (transaction rolled back); a refused mutation reports its own issue and a later mutation is still previewed |
| `ingress-publish-concurrency.spec.ts` | two publishes for one `env_kind` serialize: exactly one is `noop:false` per distinct hash, `active` count is 1, and the loser gets the winner's snapshot or `INGRESS_PUBLISH_IN_PROGRESS` — never a mixed document |

### 6.4 Concurrency and write safety

| Test | Asserts |
| --- | --- |
| `definitions.spec.ts` | stale `rowVersion` PATCH → `CONFLICT` 409, no write; `kind` in a patch is refused; delete of a referenced definition → `MIDDLEWARE_IN_USE` with chain ids (FK `23503` mapped) |
| `chains.spec.ts` | `setChainEntries` with a duplicate definitionId → 422; with non-contiguous order → positions normalised to the array index; a concurrent `setChainEntries` on the same `rowVersion` → 409 |
| `routes.spec.ts` | generated route PATCH/DELETE → `CONFLICT` naming `source` and `sourceRef`; generated identity unique; disabling a route frees its `name` for a new row |
| `ownership.spec.ts` (schema) | the six tables are claimed exactly once; `ingress_routes` is shared with `project` as reader only |

### 6.5 One browser scenario per phase

Format is `qa/run.mjs` + `qa/cases/*.mjs` (doc 22b §10). Add
`qa/cases/network.mjs` (planned) exporting `NETWORK_CASES` and import it in `qa/cases.mjs`.

| Phase | Case id | Steps (visible names) | Proves |
| --- | --- | --- | --- |
| P0 | `NET-P0` | goto a service → Networking; assert the chain shows the three platform middlewares in today's order; assert no "Add" affordance | the extraction did not change what the operator sees |
| P1 | `NET-P1` | open Definitions; assert the seeded `api-default`/`web-app`/`admin` chains list their entries in preset order; open one entry; assert its summary sentence | backfill + registry are real, and the library is not a fixture |
| P2 | `NET-P2` | add a rate limit (prod 100 r/s, staging 5 r/s); move it above compression; open Explain; assert four ordered steps, the reversed-response note, and the env badge after reload | resolver order, env values, explain (NET-01/02/04/08 composed) |
| P3 | `NET-P3` | at the root group set an enforced chain; open a child service; assert "Enforced by the root", the entry cannot be removed, and an `override` attempt is refused with the reason | append-only inheritance and the policy refusal |
| P4 | `NET-P4` | publish; assert the snapshot hash and "serving"; edit a value; assert "Unpublished changes"; roll back to the previous snapshot; assert the hash returns | publish/rollback is a forward publish, and saved ≠ serving |

Each case uses only `goto/click/fill/assertText/assertNoText/assertDisabled/
capturePath` so the harness contract holds (doc 22b §10). A case that cannot pass
because the public lane is on must be re-run in a lane-off fixture; the refusal is
the behaviour under test.

---

## 7. Definition of done

1. `bun --cwd packages/schema run db:global:generate` produces `0066` with no
   diff against §1.2.
2. `table-ownership.spec.ts`, `check:module-claims` and
   `check-service-surface-parity` pass.
3. `rg "traefik_middlewares|traefik_domain_routes" apps packages --glob '!*.spec.ts'`
   returns only `packages/schema` and the historical migration after P3.
4. `INGRESS_SNAPSHOT_READS` defaults to `true`; setting it to `false` restores the
   P1 in-process build, so a bad publish needs no deploy to undo.
5. Every refusal in §2.6 has a test that asserts the code and the status, not just
   "an error".
