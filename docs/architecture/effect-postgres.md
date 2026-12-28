# Effect Postgres

All database-backed API apps and services (the five database services and platform
consumers) talk to PostgreSQL through Drizzle's Effect driver (`drizzle-orm/effect-postgres` on
`@effect/sql-pg`), never through the Promise `drizzle-orm/node-postgres` handle.
Repositories run inside `Effect.gen` and `yield*` their queries directly. The
mandatory split topology gives each of the five service processes its own
`PgClient` pools over its own database (`identity_db`, `project_db`,
`runtime_db`, `fleet_db`, `health_db`), and platform data gets a dedicated pool
over `platform_db`; the global pools serve only the durable job queue
(`svc-jobs`, the three `job_queue_*` tables) and orchestrator platform-global
control ops (advisory locks, restart bootstrap, global ops). The BFF is
stateless: it opens no database or pool and uses remote auth and signed
peer/platform contracts. All application, service and platform data live in the
owning databases.

## Shape

- `GlobalDatabase` (`apps/api/shared/src/core/modules/database/global/global-database/global-database.service.ts`)
  is `EffectPgDatabase<typeof globalRelations> & { $client }`. Query builders
  (`db.select`, `db.insert`, `db.update`, `db.delete`, `db.execute`) return
  Effects; `db.execute(sql\`, 'objects')` returns typed rows.
- `DatabasePort` / `BackgroundDatabasePort` still carry `{ db }`. Inject one of
  them, then:

```ts
return yield* storage(database, (db) =>
    Effect.gen(function* () {
        return yield* db.select().from(services).where(eq(services.id, id))
    })
)
```

- `storage(database, db => Effect)` maps driver/SQL failures to `StorageFailure`
  (cause preserved; existing `StorageFailure` passes through).
- `databaseTransaction(database, tx => Effect)` runs one transaction on the
  Effect driver; it rolls back on failure or interruption and preserves typed
  domain failures while mapping database errors to `StorageFailure`.
- Never use `async`/`await`, `storage(database, () => Promise)`,
  `db.transaction(async ...)`, or `Effect.tryPromise` around a Drizzle query
  inside Effect code.

## Connections and pools

- `GlobalDatabaseModule` builds main and background `PgClient` pools as dynamic
  Effect clients (lazy URL resolution: a service process with `DB_SERVICE`
  resolves its own database via `resolveServiceDbUrl`, otherwise a
  platform-global process — orchestrator control plane/admin or jobs queue —
  uses the managed global DB or the node config snapshot; rebuilt when the URL
  changes). The global database holds only durable job queue objects and
  orchestrator platform-global control ops; it never holds service or platform
  application data. Sizes and timeouts live in `POOL_SIZING` /
  `BACKGROUND_POOL_SIZING`; `statement_timeout` travels in startup parameters.
- The agent is DB-less: no `DatabaseModule`, no global pool and no service
  database. It uses `ProjectionNodeSecretsModule`, `RemoteAuthModule`,
  `RoleCatalogueRemoteModule` and `RemoteProjectScopeCapabilitySource` over
  `PeerReads`. The BFF is DB-less as well: no `DatabaseModule`, no pool, no
  `DB_SERVICE` and no service/platform DB credentials; it uses remote auth,
  node projection and signed peer/platform contracts.
- `PlatformDatabaseResource` always builds a dedicated lazy `DynamicDatabaseClient`
  (label `platform`, max 2/min 0) from `resolvePlatformDbUrl` (explicit
  `PLATFORM_DB_URL` wins, otherwise `PLATFORM_DB_PASSWORD` on the global server
  into `platform_db`). The URL is validated eagerly at construction so a missing
  credential fails boot; there is no shared/global-handle reuse. `DatabaseModule`
  exposes it through `PlatformDatabasePort`.
- The BFF opens no database and has no pool: no `DB_SERVICE`, no service or
  platform DB credentials, no `DatabaseModule`, no schema barrel and no
  migration baseline. Peer and platform data come through signed peer read
  contracts and internal contracts (orchestrator platform, identity
  governance/notifications, fleet app instances).
- BFF static runtime closure has zero DB modules and no
  cross-owner table SQL. Project scope capabilities use
  `projectInternalReadsContract` (`projectAccess`, `environmentProjectId`)
  through `RemoteProjectScopeCapabilitySource`; the ingress route-table endpoint
  validates the ingress token then proxies fleet's built dynamic config through
  `fleetInternalReadsContract.ingressDynamicConfig` (fleet handler uses
  `TraefikIngressConfigService.buildDynamicConfig`; the BFF no longer imports
  `TraefikCoreModule` or Traefik modules). Auth/authz use `RemoteAuthModule` and
  `RoleCatalogueRemoteModule` (identity's catalogue endpoint); platform config,
  app instances and core event logs use BFF-local `remotePlatformConfigStore`
  and orchestrator platform contracts (the BFF is DB-less and always uses the
  remote platform store); setup/projection and
  platform-ingress helpers are DB-free; `CoreReachabilityModule` is removed from
  `CoreInitializationModule` and BFF `SetupModule`, and the BFF graph no longer
  contains the DB implementation `node-network-config.repository.local.ts`
  (only the token/shape file is reachable through mesh-node's optional injection,
  with no SQL). The `SHARED_TABLES` registry is deleted: ownership rules are
  `TABLE_OWNERSHIP` + `INFRASTRUCTURE_TABLES` (`local_event_outbox`,
  `event_consumer_deliveries`, `event_consumer_cursors`,
  `event_consumer_dead_letters`); `TABLE_OWNERSHIP` has no bff owner. Platform is
  the sole owner and physical writer of all 15 platform tables, including
  `audit_legal_holds` and `retention_enforcement_runs`; no exception permits
  identity or BFF writes to platform tables.
- `PlatformControlStore` keeps its local database implementation for platform/owner
  fallback use (`createPlatformControlStore` selects the local store when
  `!isSplitPlatformControlProcess(env)`). Split services and the DB-less BFF
  use the remote orchestrator platform contract rather than local platform SQL;
  the BFF static runtime closure contains zero DB modules.
  `bff-table-access.spec.ts` verifies the BFF has no schema imports or table
  ownership; `check-bff-db-boundary.ts` passes with an empty ledger (`{}`). The
  global pool remains for background outbox in split services.
- Migrations use `drizzle-orm/effect-postgres/migrator` through
  `applyGlobalMigrations` / `applyServiceMigrations` inside an Effect
  transaction (`withMigrationLock` takes `pg_advisory_xact_lock` with `SET LOCAL
  lock_timeout`). The global migrations folder is the single ops baseline
  `20261222000000_0000_global_ops_baseline`: only `job_queue_*` tables, their
  enums and indexes (no app/service/platform tables, FKs, seeds, functions or
  triggers). Service migrations are per-service baselines for the five database
  services and the platform baseline + seeds. The orchestrator migrates all five
  service DBs and `platform_db`; a service boot verifies its own applied count.
  Multi-statement
  migration files are split by `sql-statements.ts` because the Effect driver
  uses the extended protocol.

## Boundaries that stay Promise-based

- `GlobalDatabaseModule` provides only the main + background Effect `PgClient`
  pools — one Effect pool architecture.
- Better Auth remains Promise-facing because the library awaits Drizzle builders.
  Production wraps the Effect `GlobalDatabase` handle once with
  `awaitableAuthDatabase(...)` from
  `apps/api/shared/src/config/auth/database.ts`: a thin thenable proxy
  facade where each awaited builder runs via `runPromiseUnwrapped` on the Effect
  pool handle; `AuthDatabase` aliases `BetterAuthDatabase` from
  `@deployer/auth/server`. `drizzleAdapter` stays in use (schema/where conversion
  reused); `transaction` remains disabled/unsupported on the facade. No
  `AUTH_DATABASE_POOL` / `AUTH_DATABASE_CONNECTION`, `resolveUrlPool`, or
  `AUTH_POOL_SIZING` remain.
- The same facade is used by Better Auth's direct hooks (audit sink, step-up
  sink/guard, SSO loader, credential reader, authz-epoch read/bump, session-token
  hooks), so all their actual DB execution uses the Effect handle. This is the
  only remaining Promise boundary in auth.
- PermissionStore / scope capability: `PermissionStore` in
  `@deployer/auth/permissions` is Effect-native (`capabilities(actor, scope)` and
  optional `snapshot()` return `Effect`). Shared `roleTableStore`,
  `scopeCapabilityStore`, `actorCeilingStore`, `AuthzFilter`,
  `PermissionStoreService`, `RemotePermissionStore` and
  `ProjectScopeCapabilitySource` are Effect-native; `EffectPermissionStore` /
  `apps/api/shared/src/core/authz/effect-permission-store.ts` was removed and no
  `runPromiseUnwrapped` remains in `apps/api/shared/src/core/authz/**`.
  `@deployer/nest-effect` `Authz`, `scopeCapabilityStore`/`ScopeCapabilitySource`
  and access decision/middleware consume the Effect port; `authzGate` stays an
  async oRPC middleware and bridges at that single Promise edge with
  `Effect.runPromise`.
- Raw pools: no runtime admin path uses a raw `pg.Pool`. One-shot provisioning
  (`withAuthDatabase` in `core/admin-bootstrap/auth-database.ts`, still called
  unchanged by setup local initialization and admin/install seeding) opens a
  scoped single-connection Effect `PgClient` layer +
  `PgDrizzle.makeWithDefaults({ relations: globalRelations })` wrapped by
  `awaitableAuthDatabase` (same Effect driver; no `pg.Pool` /
  `drizzle-orm/node-postgres`). `shared/src/auth.ts` is type-only
  (`export type { Auth }`); no eager `drizzle.mock` instance remains. The
  service-release admin paths (`apps/api/tier/orchestrator/src/modules/service-release/**`)
  use scoped Effect `PgClient`/`SqlClient` transactions (`withAdminSqlClient`,
  `sqlClientOf`, `DynamicDatabaseClient`), including provisioning and
  migrations — no raw Promise `pg` pool there. The only runtime raw `pg`
  adapter left is the observation-only `probeExternalDatabase` in
  `packages/platform-supervisors/src/global-db/external-probe.ts` (short-lived
  max-1 pool inside `Effect.acquireUseRelease` + `Effect.tryPromise`, sanitized
  failure); test/scratch helpers under `service-release/testing/**` and specs may
  use test-only raw `pg` pools.
- Test doubles for `PermissionStore` are Effect-native; DB test mocks in
  auth/schema/service-release specs (including
  `packages/schema/src/codecs/codec-registry.spec.ts` using
  `drizzle-orm/node-postgres`) stay off the Effect driver.
- E2E harness (`apps/api/shared/src/e2e-harness/**`) probes and provisions
  through test-only scoped Effect PgClient helpers; `SharedApiRuntime.runtimePool`
  is a test-only Promise-shaped assertion handle over `DynamicDatabaseClient`,
  not raw `pg`. It injects no `DB_SERVICE` or service credentials, so its
  runtime apps stay on the isolated test database snapshot; it points
  `PLATFORM_DB_URL` at that same isolated test database (`PLATFORM_DB_PASSWORD`
  empty).
- SQLite local database remains `bun:sqlite`.
- External transports (HTTP, Docker, fs, child processes, timers) stay Promise
  boundaries at their adapters.
- Admin/maintenance commands (admin bootstrap, setup, DB probes, mesh
  `testNodeConfigDb`, service-release provisioning/migration) use Effect
  PgClient / `DynamicDatabaseClient`; CLI
  entrypoints run them with `Effect.runPromise`.

## Service clients

Use the Effect client API only inside Effect code:

```ts
const token = yield* identityInternalToken({ source: 'svc-bff' })
const value = yield* clients
    .systemActorEffectFor('identity', identityNotificationsInternalContract, token)
    .listChannels({})
```

Token helpers return `Effect<string, Error, PlatformSecret>`; clients from
`effectFor` / `systemActorEffectFor` / `effectClientForWithHeaders` are
`@orpc/effect` clients. Promise `bind`/`systemActorFor`/`for` paths are removed
or deprecated; do not wrap clients in `Effect.tryPromise`.
