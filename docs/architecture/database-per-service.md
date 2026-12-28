# Database per service

> **Status:** mandatory split topology. The five database services each have their own database and role: `identity` (`identity_db`), `project` (`project_db`), `runtime` (`runtime_db`), `fleet` (`fleet_db`) and `health` (`health_db`), plus the mandatory platform database `platform_db` (role `platform`). The BFF is a stateless contract client with no database, no `DB_SERVICE`, no `DatabaseModule` and no schema baseline. There is no shared-mode switch, no per-service mode variable and no fallback from a service to the global database. Credentials are explicit for the five services (`SERVICE_DB_<SVC>_PASSWORD` / `SERVICE_DB_<SVC>_URL`) and platform (`PLATFORM_DB_PASSWORD` / `PLATFORM_DB_URL`); a process holds only its own service credentials, the BFF gets none, and production enforces the 32-character secret floor.
>
> The global database is **only** for durable job queue state (`svc-jobs`) and orchestrator platform-global control ops (advisory locks, restart bootstrap, global ops). Its schema is one fresh-install baseline, `packages/schema/migrations/global/20261222000000_0000_global_ops_baseline/migration.sql`: enums `job_queue_status`, `job_queue_dead_letter_reason`, `job_queue_schedule_kind`; tables `job_queue_jobs`, `job_queue_dead_letters`, `job_queue_schedules`; and their indexes. No app/service/platform tables, FKs, seeds, functions or triggers. All application, service and platform data live in their owning databases; the platform baseline (`packages/schema/migrations/services/platform/20261214020000_0000_baseline`) plus its seeds (`20261221000000_0001_platform_seeds`) are authoritative. Fresh installs need no prune, and there is no cutover.
>
> The agent is DB-less: it uses `ProjectionNodeSecretsModule`, `RemoteAuthModule`, `RoleCatalogueRemoteModule` and `RemoteProjectScopeCapabilitySource` over `PeerReads`, with no `DatabaseModule` or global database. The BFF is stateless too: no database, no `DB_SERVICE`, no pool, and no schema barrel or migration baseline; it reaches peer and platform data through signed contracts. Setup local-init/fresh install applies the global ops baseline, provisions and migrates the five service databases and `platform_db` and seeds the admin into `identity_db`; orchestrator restart bootstrap applies the global ops baseline and seeds the default admin into `identity_db`. Five service processes have a historical live split-DB boot proof (see [Live boot proof](#live-boot-proof-five-processes-split-databases)); full compose/Swarm deployment under the mandatory topology remains unproven. Shared-table FDW and `postgres_fdw` are removed entirely (`service-database-fdw*` and the URL helper service are deleted), cross-owner reads use peer read contracts, and `SHARED_TABLES` is deleted (ownership rules are `TABLE_OWNERSHIP` and `INFRASTRUCTURE_TABLES`).

## Why

Each of the five database service processes imports `DatabaseModule`, which resolves one URL and opens its pools against its own database; platform data always uses the dedicated `PlatformDatabasePort` over `platform_db`. The BFF is stateless: it opens no database or pool and uses peer and platform contracts. `TABLE_OWNERSHIP` in `packages/schema/src/ownership/table-ownership.ts` makes one-writer a declared, tested rule (`table-ownership.spec.ts`), but it is not a physical boundary: the schema package still holds code for every owner. The split makes it physical: one role per owner, separate credentials, and cross-owner reads only through contracts (`ServiceClient`) or an event-fed local copy.

## Decisions

| Topic | Decision |
|---|---|
| Topology | Mandatory split: one Postgres server hosts one database and one role per owner: `identity_db`/`identity`, `project_db`/`project`, `runtime_db`/`runtime`, `fleet_db`/`fleet`, `health_db`/`health`, and mandatory `platform_db`/`platform`. A database-backed container receives only its own credentials; the stateless BFF receives no DB credentials. |
| BFF | Stateless contract client: no database, no `DB_SERVICE`, no `DatabaseModule`, no schema barrel or baseline, no tables. It uses remote auth and node projection, and reaches peer/platform data through signed contracts. |
| Mode selection | None. There is no shared mode, no `SERVICE_DB_MODE`, no `SERVICE_DB_<SVC>_MODE` and no `PLATFORM_DB_MODE`; the env schema ignores legacy mode env vars (undeclared keys are stripped, not acted on). |
| Global database | Only durable job queue (`svc-jobs`: the three `job_queue_*` tables, their enums and indexes) and orchestrator platform-global control ops (advisory locks, restart bootstrap, global ops). No app, service or platform tables, FKs, seeds, functions or triggers. |
| Cross-service FKs | No cross-service foreign keys. Per-service baselines drop them (the columns stay plain `uuid` plus indexes); the global ops baseline contains only job queue objects, and the platform baseline defines no cross-database FK. |
| Cascade cleanup | Work a cascade used to do moves to the `service.deleted` event consumer. Project emits it per deleted service row, runtime consumes it for deploy-side teardown. Health-row cleanup has no consumer yet. |
| Cross-service reads | A contract call through `ServiceClient`, or an event-fed local copy. Direct queries against another service's tables are what the split removes. Shared-table FDW is deleted. |
| Roles / authz | Identity remains the single writer of the authz tables. Every non-identity service (and the BFF) reads the catalogue through `RemotePermissionStore`, served by identity's catalogue endpoint. The 30 s staleness in `RoleCatalogueRefresher` (`SEC-055`) is unchanged; there is no second event-fed role table. |
| Agent | DB-less: no `DatabaseModule` or global database. It uses `ProjectionNodeSecretsModule`, `RemoteAuthModule`, `RoleCatalogueRemoteModule` and `RemoteProjectScopeCapabilitySource` over `PeerReads`. |
| Migrations | The orchestrator is the single migrator for all five service databases and `platform_db`; the global ops baseline is applied by orchestrator bootstrap/setup. A service boot verifies its own applied count and fails closed if it is behind. Global migrations are job-queue-only ops objects. |
| Replicas | Per-database read replicas. `SERVICE_DB_<SVC>_REPLICA_URLS` is only the boot default; the policy (count, lag/CPU/connection thresholds) is meant to live in platform config and be reconciled by the orchestrator (not built). |
| Platform tables | All 15 platform-owned tables live only in `platform_db` (role `platform`), provisioned and migrated (baseline + seeds) by the orchestrator from `PLATFORM_DB_PASSWORD` or an explicit `PLATFORM_DB_URL`. `PlatformDatabasePort` always opens a dedicated lazy pool over `platform_db`; there is no global-handle shared branch and no fresh-install prune. Split services, the BFF platform/compliance surfaces and notifications reach platform data through signed system-actor internal contracts; no direct FDW or shared-DB SQL exists. There is no cutover. |

## Local SQLite is node state, not per-service

The local SQLite file is node-scoped PLATFORM state, not per-service domain data: `node_config` (node identity, persisted database URL, setup state), the mesh and cluster-node records, `platform_settings`, the deployed-release record, and the setup and upgrade journals. It is not split per service.

One file per node is deliberate. Every tier app on the node must read the same node identity and the same persisted database URL; a per-service copy would recreate the split-brain the platform already fixed. The per-service physical-ownership rule in this document applies to the global Postgres domain databases only.

`LOCAL_TABLE_OWNERSHIP` (`packages/schema/src/ownership/local-table-ownership.ts`) declares every local table as `node` and `local-table-ownership.spec.ts` fails when `src/local` and the registry drift. If a service-owned local table is added later, it gets its own subpath, its own table and an explicit owner — never a second copy of node state.

## Trade-offs accepted

- No cross-database transactions or foreign keys: integrity between services becomes eventual (sagas, idempotent consumers, orphan sweeps).
- Analytics that read another service's history (for example identity reading deployments/services) need a read model and a backfill.
- More to operate: five service migration paths plus the platform database, pools, backups and replica sets instead of one of each.

## Platform tables

`TABLE_OWNERSHIP` declares 15 platform tables: `app_config`, `platform_plans`, `retention_policies`, `retention_enforcement_runs`, `audit_legal_holds`, `compliance_evidence_bundles`, `dsar_requests`, `app_instances`, `platform_audit_events`, `platform_audit_checkpoints`, `schema_version`, `seed_version`, `core_event_streams`, `core_event_logs`, `control_plane_leases`. All 15 live in `platform_db` (role `platform`), which is mandatory for every database-backed process (the five services, workers and orchestrator); the stateless BFF receives no platform DB credentials and reaches platform data through signed contracts. `platform` is not a `DbService`; its database is selected separately by `resolvePlatformDbUrl`, with an explicit non-empty `PLATFORM_DB_URL` winning and otherwise `postgresql://platform:<PLATFORM_DB_PASSWORD>@<global host>:<port>/platform_db`.

Schema and migrations: global migrations are **platform-free and service-free**. The single global baseline `20261222000000_0000_global_ops_baseline` creates only the durable job queue objects (enums `job_queue_status`, `job_queue_dead_letter_reason`, `job_queue_schedule_kind`; tables `job_queue_jobs`, `job_queue_dead_letters`, `job_queue_schedules`; their indexes) and no app/service/platform tables, FKs, seeds, functions or triggers (`packages/schema/src/__tests__/global-migrations-platform-free.spec.ts`). The platform baseline `packages/schema/migrations/services/platform/20261214020000_0000_baseline` creates all 15 tables/indexes/enums/sequences/triggers/defaults with no cross-database FK. `20261221000000_0001_platform_seeds` adds idempotent seeds: `platform_plans` 4 rows (`free`, `starter`, `team`, `enterprise`), `retention_policies` 3 rows (`platform_audit`, `auth_audit`, `runtime_logs`), and `app_config` key `tenant.default_organization_id` with JSON literal `"00000000-0000-0000-0000-000000000001"` (the platform database has no `organization` table). `schema_version` and `seed_version` have no seed rows (unchanged).

### PlatformDatabasePort and runtime routing

`DatabaseModule` provides and exports the shared `PlatformDatabasePort` globally (`apps/api/shared/src/core/modules/database/storage.ts`, resource `global/platform-database.ts`). Platform data is always dedicated:

- **Dedicated, always:** `PlatformDatabaseResource` opens its own lazy `DynamicDatabaseClient` (label `platform`, sizing max 2/min 0) with the URL from `resolvePlatformDbUrl(env, managed.configFor('globalDb'))`. The resolver is validated eagerly at construction (missing password or invalid URL fails boot); it does not connect or query at construction; the probe is `SELECT 1`; lifecycle closes the pool on shutdown. There is no shared/global-handle reuse branch.

`PlatformControlStore` is factory-injected with `PlatformDatabasePort`. `PostgresControlPlaneLeaseRecorder` probes `control_plane_leases` through the platform handle when the local store is used while `ControlPlaneLeaderService`'s advisory-lock session remains on `GLOBAL_DATABASE_POOL` (locks stay platform-global; there is no cross-database lock guarantee).

Consumers routed to `PlatformDatabasePort`:

- **Platform-control consumers:** `PlatformControlStore`, `AppConfigService`, `PlatformConfigService` and `AppInstanceService`, `CoreEventLogRepository` and `CoreEventStreamRepository`, and the role-catalogue loader when `PlatformControlStore` is present. The outbox/cursor stay on `BackgroundDatabasePort`; `PostgresEventBus` stays on `GLOBAL_DATABASE_POOL` for LISTEN/NOTIFY only; auth/identity tables remain on `identity_db`.
- **Orchestrator:** `PlatformGovernanceRepository` (the 7 platform tables `platform_audit_events`, `platform_audit_checkpoints`, `compliance_evidence_bundles`, `dsar_requests`, `retention_policies`, `retention_enforcement_runs`, `audit_legal_holds`) uses `PlatformDatabasePort`; platform-host contract operations execute against `platform_db`.
- **Identity:** `AuditRetentionRepository` and its scheduler use `PlatformControlStore` only (remote orchestrator platform contract for split identity) to read retention policy, list/create/release `auth_audit` legal holds, and record retention enforcement runs; identity has no direct SQL against `retention_policies`, `audit_legal_holds` or `retention_enforcement_runs`. `auth_audit_events` stays on `DatabasePort`. The auth-audit prune path runs the identity-local `auth_audit_events` transaction + identity advisory lock and asks the platform store for holds.
- **Fleet:** `GithubAppsStore` `app_config` fallback (`getWebhookSecret`, `putManifestState`, `consumeManifestState`) uses `PlatformDatabasePort`; fleet tables stay on `fleet_db`.
- **Runtime:** platform fallbacks in build-servers/secrets-providers/registry-gc/docker-cleanup stores (`app_config`), metering (`app_config`), observability (`retention_policies`), and deployment plan fallback (`platform_plans`, no cross-DB join) use `PlatformDatabasePort`; runtime tables stay on `DatabasePort`.
- **Project/service repositories:** `platformPlans` join fallbacks remain on the project DB, used only when `PlatformControlStore` is absent (production modules always provide the store). This is a documented residual gap.
- **BFF:** no `platform_db` pool and no `PLATFORM_DB_*` credentials; platform audit/compliance/retention/legal-hold and notification/alert/on-call operations are contract-mediated through the orchestrator platform contract, identity governance/notifications contracts and fleet app-instance contract.
- **E2E harness:** sets `PLATFORM_DB_URL` to the single isolated test database (`PLATFORM_DB_PASSWORD` empty) so the platform resource binds the same test DB; there is no shared-mode neutralization or `PLATFORM_DB_MODE` override.

### Provisioning, upgrade, and fresh split

`ServiceDatabaseProvisioner.bootstrap()` in `apps/api/tier/orchestrator/src/modules/service-release/service-database.ts` is mandatory for every boot/upgrade path:

- Ensures each `DB_SERVICES` entry (`identity`, `project`, `runtime`, `fleet`, `health`) exists: creates role `<svc>` with `SERVICE_DB_<SVC>_PASSWORD` and database `<svc>_db` owned by it (converging the password), then applies the service's migrations from `migrations/services/<svc>`.
- Always provisions `platform_db`: resolves the platform URL, ensures role `platform` and database `platform_db`, and applies the platform baseline + seeds. There is no mode gate, no selected-services gate and **no prune step**; fresh global migrations never create platform tables, so there is nothing to prune.
- Setup local-init/fresh install applies the global ops baseline, provisions and migrates the five service databases and `platform_db` and seeds the admin into `identity_db`. Orchestrator restart bootstrap applies the global ops baseline and seeds the default admin into `identity_db`.
- Admin SQL in the service-release provisioning path uses scoped Effect `PgClient`/`SqlClient` transactions (`withAdminSqlClient` / `DynamicDatabaseClient`), not a raw Promise `pg.Pool`. Failures raise `ServiceReleaseError` (`UPGRADE_SERVICE_DB_*`, `UPGRADE_PLATFORM_DB_*`) and admin URL failures use `UPGRADE_DB_ADMIN_URL_MISSING` with the service named.
- The upgrade coordinator runs the same ensure/migrate path at orchestrator boot and in the per-service upgrade path; platform ensure/migrate is unconditional via `platformDatabase()`. Platform failure codes are `UPGRADE_PLATFORM_DB_PASSWORD_MISSING`, `_SETUP_FAILED`, `_MIGRATION_FAILED`. `bootstrap()`'s returned `services` list remains `DbService[]` (platform is not listed).
- `ServicesTierProvisioner` forwards every spawned database-backed tier app/worker only its own database credentials (`DB_SERVICE`, `SERVICE_DB_URL`, `SERVICE_DB_PASSWORD`) plus the platform connection (`PLATFORM_DB_URL` resolved from `resolvePlatformDbUrl`, and `PLATFORM_DB_PASSWORD` when non-empty). The BFF gets no database credentials at all (no `DB_SERVICE`, `SERVICE_DB_*` or `PLATFORM_DB_*`). It never emits mode variables.
- Compose and env wiring is mandatory: `docker-compose.services.dev.yml`, `docker-compose.dev.yml` (stateless BFF with no DB credentials), `docker-compose.prod.yml` (orchestrator), `.env.example` and `.env.prod.example` list `SERVICE_DB_{IDENTITY,PROJECT,RUNTIME,FLEET,HEALTH}_{PASSWORD,URL}`, `PLATFORM_DB_PASSWORD`/`PLATFORM_DB_URL`, and no mode variables; the BFF block carries no `DB_SERVICE`, `SERVICE_DB_*` or `PLATFORM_DB_*` env.

### Operator flow

**Fresh mandatory install:** set every `SERVICE_DB_<SVC>_PASSWORD` (five services; 32+ chars in production) or explicit `SERVICE_DB_<SVC>_URL`, plus `PLATFORM_DB_PASSWORD` (32+ chars in production) or explicit `PLATFORM_DB_URL`, then deploy. Setup local-init/fresh install applies the global ops baseline, provisions and migrates the five service databases and `platform_db` (baselines + platform seeds), and seeds the admin into `identity_db`. Orchestrator restart bootstrap applies the global ops baseline and seeds the default admin into `identity_db`. The BFF needs no database credentials. There is no prune and no cutover. Full compose/Swarm proof under this topology remains unproven.

**Rollback:** backup/PITR/backup of the affected owner database (or `platform_db`), not a mode switch. There is no shared-database fallback and no cutover tool. Restore from a verified backup/PITR; rows written only to a split database need an explicit copy-back if that is the chosen recovery source.

### No cutover

There is no `service-database-cutover` tool, controller, orchestrator contract action (`serviceDatabaseCutover`/`finalize`/`rollback`), authz declaration or pre-mandatory migration path. `service-database-url.ts` and all cutover specs/scripts are deleted. Fresh installs provision the split topology directly.

### Remaining physical coupling and honest gaps

- Project/service repository `platformPlans` join fallbacks remain on the project DB when `PlatformControlStore` is absent (not edited due ownership; production modules always provide the store).
- No cross-database advisory lock or two-phase commit; `ControlPlaneLeaderService` advisory locks remain on the global pool (platform-global control scope only).
- `schema_version`/`seed_version` have no seed rows.
- The BFF static runtime closure has zero DB modules: it uses `RemoteAuthModule`, `RoleCatalogueRemoteModule`, BFF-local `remotePlatformConfigStore`/orchestrator platform contracts, DB-free setup/projection and DB-free platform-ingress helpers. It owns no database or tables and reaches platform/peer data through contracts.

`postgres_fdw` is removed entirely from the app: no platform table list, no platform writable allowlist, no sequence grants, no local column defaults, no platform planner/convergence path, and no shared-table read path. No FDW server or foreign table exists in any database.

Split services and the BFF reach platform data through signed system-actor internal contracts instead:

- `orchestrator-contracts` platform internal contract (`orchestratorPlatformInternalContract`): per-key `app_config` (plus the non-secret `authz.mode.` prefix for role-catalogue settings), `platform_plans` / `retention_policies` / `schema_version` / `seed_version` reads, `control_plane_leases` record, `core_event_logs` / `core_event_streams` reads and appends, app-instance operations, legal holds/retention policy/run operations, AND the platform-owned audit/compliance surface added in D3: `appendPlatformAuditEvent`, `listPlatformAuditEvents`, `windowPlatformAuditEvents`, `exportPlatformAuditEvents`, `getPlatformAuditStats`, `listPlatformAuditCheckpoints`, `prunePlatformAudit`, `countPlatformAuditEvents`, `countPlatformAuditEventsByAction`, `listRetentionPolicies`, `upsertRetentionPolicy`, `listLegalHolds`, `getLegalHold`, `listRetentionRuns`, `insertComplianceEvidenceBundle`, `listComplianceEvidenceBundles`, `getComplianceEvidenceBundle`, `insertDsarRequest`, `updateDsarRequest`, `listDsarRequests`, `getDsarRequest`, `dsarRequestSummary`. The orchestrator platform host executes the SQL, hash chain, checkpoints and advisory locks through its `platform_db` handle.
- Identity governance contract: existing `auth_audit`-scope retention/legal-hold operations plus D3 compliance read ops `dsarIdentityRead`, `dsarIdentityOwnership`, `authzGrantCounts` (memberships, role grants, auth-audit rows, sole-ownership facts and live authz grant totals; no secrets).
- Identity notifications contract (`identityNotificationsInternalContract`, 50 ops): channels/deliveries/incidents, preferences, maintenance windows, alert rules/silences/states, on-call schedules/overrides/policies/users/escalations, and dispatcher `dispatchAlert`/`deliverToChannel` for the BFF notification/alert/on-call/email screens. Identity remains the local owner and runs the shared notification repositories, dispatcher and workers locally; BFF modules use BFF-local remote adapters and no longer import shared notification repository/dispatcher modules.
- Fleet app-instance internal contract: `app_instances`.

Ownership rules are only `TABLE_OWNERSHIP` + `INFRASTRUCTURE_TABLES`; `TABLE_OWNERSHIP` has no bff owner. `platform` is the sole owner and physical writer of all 15 platform tables, including `audit_legal_holds` and `retention_enforcement_runs`, with no exception permitting identity or BFF writes to platform tables. The split-service guard `split-service-table-access.spec.ts` enforces an empty cross-owner allowlist for all service sources; the BFF is a stateless contract client with zero DB modules and no schema imports (see [BFF ownership and contracts](#bff-ownership-and-contracts)).

Transactional and consistency caveats:

- There is no two-phase commit between a local service database and a remote platform contract call. `core_event_logs` append is remote/best-effort after the local operation (the existing `BaseEventService` batch retry, not atomic with the local transaction).
- `app_config`, `control_plane_leases` and `app_instances` writes are remote calls. The control-plane lease recorder remains warning-only: a recorder failure is swallowed and the advisory lock, not the recorded lease, is authority.
- Identity's platform contract calls run on `platform_db`; its local auth prune locks `identity_db` and reaches platform legal holds/runs via the store/contracts. Correctness relies on disjoint local scope predicates (`scope = 'auth_audit'` vs `scope = 'platform_audit'`); a platform-owned lock row or transactional contract is the future fix if those scopes ever interact.
- With mandatory `platform_db`, the control-plane advisory lock stays on the global database pool while platform rows live in `platform_db`: there is no cross-database advisory lock guarantee, and no two-phase commit across databases.
- `local_event_outbox` and the consumer tables stay local to each service database; the transactional outbox remains local.

## Configuration surface

`packages/config/env/src/service-database.ts` exports the whole per-service URL model (mandatory split; there is no mode selector):

| Export | Behaviour |
|---|---|
| `DB_SERVICES` | The five database-owning services: `identity`, `project`, `runtime`, `fleet`, `health`. |
| `SPLIT_READY_SERVICES` | Equals `DB_SERVICES`; all five database services are split. |
| `serviceDbName(service)` | `<service>_db` (only the five DB services: `identity_db`, `project_db`, `runtime_db`, `fleet_db`, `health_db`). |
| `resolveServiceDbUrl(service, env, global)` | The one place that derives a service's URL: explicit `SERVICE_DB_<SVC>_URL` wins, otherwise `postgresql://<service>:<SERVICE_DB_<SVC>_PASSWORD>@<host>:<port>/<service>_db`; a missing password throws (SEC-020: no default). No shared fallback. |
| `resolveServiceReplicaUrls(service, env)` | Comma-separated `SERVICE_DB_<SVC>_REPLICA_URLS`, trimmed and empty entries removed. Declared, not consumed by a reconciler yet. |
| `platformDbName()` | `platform_db`. |
| `resolvePlatformDbUrl(env, global)` | Platform URL: non-empty `PLATFORM_DB_URL` wins; otherwise `postgresql://platform:<PLATFORM_DB_PASSWORD>@<host>:<port>/platform_db`; missing password throws (SEC-020). No shared fallback. |
| `isSplitReady(service)` | Predicate that is true for every `DB_SERVICES` entry; all five services are split-ready. |

Environment keys:

| Key | Meaning |
|---|---|
| `DB_SERVICE` | Which service this process is (`identity`, `project`, `runtime`, `fleet`, `health`). Absent on platform-global processes (orchestrator control plane/admin, jobs queue) that use the global database only for platform-global ops. The BFF and agent are DB-less and have no database or `DB_SERVICE`. |
| `SERVICE_DB_URL` | This process's own database URL when given explicitly (process-relative; only its own role). |
| `SERVICE_DB_PASSWORD` | The password of this process's own role (process-relative; only its own role). |
| `SERVICE_DB_<SVC>_URL` | Explicit per-service URL; wins over the derived URL. Available for the five services; the BFF has no service DB URL. |
| `SERVICE_DB_<SVC>_PASSWORD` | Password used to derive that service's URL. Required for every DB service when no explicit URL is given; production enforces a 32-character floor (`PRODUCTION_SECRET_MIN_LENGTHS`). Orchestrator holds all five; each container gets only its own. |
| `SERVICE_DB_<SVC>_REPLICA_URLS` | Comma-separated read-replica URLs; boot default only. |
| `SERVICE_DB_MIGRATE_ON_BOOT` | Default `false`. `true` is the explicit standalone/dev fallback that applies the service's migrations during its own boot instead of leaving it to the orchestrator. |
| `PLATFORM_DB_URL` | Explicit platform database URL; wins over the derived URL. |
| `PLATFORM_DB_PASSWORD` | Password for role `platform`; required when no explicit `PLATFORM_DB_URL` is set (SEC-020: no default). Production enforces a 32-character floor. Mandatory in every topology. |
| `AUTH_PROVIDER` / `AUTH_SERVICE_URL` | Identity is always the auth authority and runs `local` (forced in compose on identity and the identity-scope delivery worker). Every other process, including the BFF, runs `remote` with `AUTH_SERVICE_URL` (compose default `remote`). |
| `ROLE_CATALOGUE_SOURCE` | `auto` (default), `database`, or `identity`. `auto` derives `identity` for every non-identity service process and `database` for identity; the DB-less agent uses `RoleCatalogueRemoteModule`. An explicit `database` on a non-identity service fails boot. |

`resolveServiceDbUrl` precedence:

1. A non-empty `SERVICE_DB_<SVC>_URL` is used as-is.
2. Otherwise `postgresql://<service>:<SERVICE_DB_<SVC>_PASSWORD>@<global host>:<port>/<service>_db`. A missing password throws; there is no default password and no global-database fallback.

`resolvePlatformDbUrl` follows the same shape: a non-empty `PLATFORM_DB_URL` wins; otherwise it builds `postgresql://platform:<PLATFORM_DB_PASSWORD>@<global host>:<port>/platform_db` and throws when `PLATFORM_DB_PASSWORD` is missing. Compose dev/prod wire `PLATFORM_DB_URL` and `PLATFORM_DB_PASSWORD` (no mode variable); `.env.example` / `.env.prod.example` document the same mandatory keys.

### Process URL

`apps/api/shared/src/core/modules/database/global/process-database-url.ts` adapts a process's generic `DB_SERVICE` / `SERVICE_DB_URL` / `SERVICE_DB_PASSWORD` onto the per-service keys above and returns both the URL and its `origin`:

| Step | Condition | Origin |
|---|---|---|
| 1 | `DB_SERVICE` defined (one of the five service processes) | `service` — the process's own database via `resolveServiceDbUrl` |
| 2 | `DB_SERVICE` absent and `MANAGED_GLOBAL_DB_ENABLED` | `managed` — the platform-global control database |
| 3 | otherwise | `snapshot` — the URL onboarding persisted in `node_config` |

A service process resolves eagerly and fails boot if `DB_SERVICE` lacks its own credentials (it never falls back to the global database). A platform-global process (orchestrator control plane/admin, jobs queue) has no service schema and uses the global database only for platform-global ops (job queue, advisory locks, restart bootstrap); it resolves lazily so onboarding can persist the URL after boot. The agent is DB-less and opens no database pool. The BFF is also DB-less: it has no `DB_SERVICE` and opens no database pool. The main + background two-pool design is unchanged, and both pools share the same resolver.

## Migrations

### Layout and discovery

```text
packages/schema/migrations/services/<service>/<timestamp>_<tag>/migration.sql
```

`packages/schema/src/migrations.ts` resolves it:

- `serviceMigrationsDir(service)` walks up to `migrations/services/<service>`, validates the service name as a path segment, and throws when the folder has no committed `<timestamp>_<tag>/migration.sql` yet.
- `hasServiceMigrations(service)` answers the rollout question without throwing: false for a service with no committed migrations.
- `listServiceMigrations(service)` returns the folder's migrations in the order the migrator applies them.

`packages/schema/drizzle.config.service.ts` is parameterised by `DB_SERVICE`; it reads `SERVICE_DB_<SERVICE>_URL` and points at `src/service/<service>/index.ts` and `migrations/services/<service>`. The package scripts are `db:service:generate` and `db:service:push`. At the time of writing the `drizzle-kit` / `drizzle-orm` version mismatch keeps generation from being the normal path (see [Known caveats](#known-caveats)); the baselines are hand-written/checked by specs.

Global migrations and every service baseline are separate: the single global ops baseline creates only durable job queue enums/tables/indexes (no app/service/platform tables, FKs, seeds, functions or triggers). Each of the five service baselines is generated from the declared service schema with cross-service FKs stripped and outbox infrastructure included; the platform baseline + seeds live under `migrations/services/platform`. The BFF has no schema barrel or migration baseline.

### Executor

`apps/api/shared/src/core/modules/database/migrations/service-migrations.ts` is the reusable executor, not orchestrator-private code:

- `withMigrationLock(database, work)` runs `SET LOCAL lock_timeout = '120000ms'`, `SELECT pg_advisory_xact_lock(0x00015eee, 1)`, then `work()` inside one `GlobalDatabase` Effect transaction. The lock is transaction-scoped (released by COMMIT/ROLLBACK/connection loss) and the work runs on the same transaction handle, so DDL and journal writes commit or roll back atomically. It does not take a dedicated raw connection outside the Effect driver.
- `applyServiceMigrations({ service, db })` refuses a service with no committed folder (`ServiceMigrationsMissingError`), resolves the folder, and runs `applyGlobalMigrations` under the lock. It reuses the global migrator's SQLSTATE classification: duplicate-object states are `already-applied`; anything else is a typed failure.
- `appliedServiceMigrations(db)` counts `drizzle.__drizzle_migrations` and treats a missing journal (`42P01`) as 0 applied. It is what boot verification uses.
- `expectedServiceMigrations({ service })` returns the folder size for any service with committed migrations; `undefined` when the process has no `DB_SERVICE` (platform-global). It has no mode selector.

The orchestrator's in-tree service-release provisioner (`apps/api/tier/orchestrator/src/modules/service-release/service-database.ts`) plans and creates each role and database (`ensureServiceDatabase` via a scoped Effect `SqlClient`), then calls `applyServiceMigrations` through `migrateServiceDatabase`. `bootstrap()` ensures + migrates every `DB_SERVICES` entry (`identity`, `project`, `runtime`, `fleet`, `health`) and then always runs `platformDatabase()` (role `platform` / database `platform_db`, platform baseline + seeds). There is no mode check, no fresh-split prune and no `_PRUNE_FAILED` path. Platform failures use `UPGRADE_PLATFORM_DB_*` codes (`_PASSWORD_MISSING`, `_SETUP_FAILED`, `_MIGRATION_FAILED`), while admin URL failures keep `UPGRADE_DB_ADMIN_URL_MISSING` with service `platform`. The upgrade coordinator runs the same ensure/migrate + platform step at boot and per-service replacement (`UPGRADE_PLATFORM_DB_FAILED`). See [Platform tables](#platform-tables) and [`service-release-versions.md`](service-release-versions.md).

### Cross-service reads: peer read contracts only (shared-table FDW removed)

Shared-table `postgres_fdw` is removed. All shared-module cross-owner SQL is converted to owning-service peer read contracts, and the `SHARED_TABLES` registry is deleted. `service-database-fdw.ts`, its unit spec, its integration spec, and `service-database-url.ts`/spec are deleted; no `postgres_fdw` remains in the app.

`ServiceDatabaseProvisioner` only ensures and migrates service databases plus mandatory `platform_db`; the upgrade coordinator has no foreign-table convergence step. Split services read peers through `projectInternalReadsContract`, `runtimeInternalReadsContract`, `fleetInternalReadsContract`, `identityInternalReadsContract` and the other peer-only internal contracts listed below. `packages/schema/src/ownership/table-ownership.spec.ts` and `split-service-table-access.spec.ts` assert ownership against `TABLE_OWNERSHIP` and `INFRASTRUCTURE_TABLES`, and the split integration specs assert zero foreign servers and foreign tables in every split service database, `platform_db` and the global ops database.

`SPLIT_READY_SERVICES` covers all five database services; split is mandatory. Identity requires remote auth on every peer (see [`auth-authority.md`](auth-authority.md)); there is neither a platform nor a shared-table FDW opt-in gate.

#### BFF ownership and contracts

The BFF is a stateless contract client: it owns no database, no tables and no schema
barrel or migration baseline, and it has no `DB_SERVICE`, no `DatabaseModule` and no
database pool. Its static runtime closure contains zero DB modules and no cross-owner
table SQL; `check-bff-db-boundary.ts` passes with an empty ledger (`{}`). `TABLE_OWNERSHIP`
has no bff owner. The structural guards are
`packages/schema/src/ownership/split-service-table-access.spec.ts` (five split services,
zero cross-owner allowlist) and `packages/schema/src/ownership/bff-table-access.spec.ts`
(verifies the BFF has no schema imports or table ownership and asserts no BFF
cross-owner table writes).

Ownership registry: `SHARED_TABLES` is deleted. Ownership rules are `TABLE_OWNERSHIP` +
`INFRASTRUCTURE_TABLES` (`local_event_outbox`, `event_consumer_deliveries`,
`event_consumer_cursors`, `event_consumer_dead_letters`). `TABLE_OWNERSHIP` now includes
the 6 previously shared-only fleet tables (`preview_environments`,
`middleware_definitions`, `middleware_values`, `middleware_chains`,
`middleware_chain_entries`, `ingress_config_snapshots`). Platform is the sole owner and
physical writer of all 15 platform tables, including `audit_legal_holds` and
`retention_enforcement_runs`; no exception permits identity or BFF writes to platform
tables. No shared-readers registry remains.

BFF reads and writes are contract-mediated (D1-D3 history):

- **Platform audit/compliance (orchestrator platform contract).** `PlatformAuditRepository`, `PlatformAuditRetentionRepository` and `ComplianceRepository` (`apps/api/tier/bff/src/modules/platform-audit/repositories/**`) call `orchestratorPlatformInternalContract` through a signed `svc-bff` system-actor claim and `identityGovernanceInternalContract` for identity compliance reads (`dsarIdentityRead`, `dsarIdentityOwnership`, `authzGrantCounts`); `auth_audit` legal-hold create/release routes through `identityInternalContract` (`createAuthAuditLegalHold`/`releaseAuthAuditLegalHold`) to identity. The BFF issues no direct platform SQL.
- **Notifications (identity internal contract).** `identityNotificationsInternalContract` exposes 50 peer-only ops implemented by identity's `IdentityNotificationsActionsInternalController`; the BFF `notifications`, `alerts`, `email` and `on-call` modules provide BFF-local remote adapters and import only pure helper subpaths. The BFF owns no notification tables.
- **Shared notifications stay identity-local.** `apps/api/shared/src/core/modules/notifications/**` keeps its direct identity-table SQL and workers unchanged for local ownership; BFF no longer loads those repositories.
- **Remaining direct cross-owner SQL inventory:** none in the BFF or identity platform paths; the BFF static runtime closure contains zero DB modules and `check-bff-db-boundary.ts` passes with an empty ledger (`{}`). `runtime` `retention_policies` reads are contract-routed. Identity's auth-audit retention repository/scheduler use `PlatformControlStore` only (remote orchestrator platform contract for split identity) to read retention policy, list/create/release `auth_audit` legal holds and record retention enforcement runs; its prune runs the identity-local `auth_audit_events` transaction + identity advisory lock and asks the platform store for holds, with no direct `audit_legal_holds`/`retention_enforcement_runs`/`retention_policies` SQL in identity.
- **D1 update (2026-12-21) — peer read contracts; shared-table FDW removed:** `identityInternalReadsContract`, `projectInternalReadsContract`, `runtimeInternalReadsContract`, `fleetInternalReadsContract` (prefixes `/internal/<svc>/reads`) replace direct cross-owner reads in all five split tier services (health, identity, project, runtime, fleet). `PeerReads`/`requirePeerReads` (`apps/api/shared/src/core/modules/peer-reads/peer-reads.ts`) signs a short-lived system-actor claim, routes through `ServiceClientRegistry.bindEffectWithHeaders`, maps failures to `StorageFailure`, and fails closed without secret/peer client. Shared-table FDW is removed and the `SHARED_TABLES` registry is deleted; unregistered split-service reader gaps are none.
- **FDW removed:** `service-database-fdw.ts`, `service-database-fdw.spec.ts`, `service-database-fdw.integration.spec.ts` and `service-database-url.ts`/spec are deleted. `ServiceDatabaseProvisioner` has no `foreignTables()` method and the upgrade coordinator has no foreign-table step. Split integration specs assert zero foreign servers and foreign tables in the five service databases, `platform_db` and the global ops database; `postgres_fdw` is not used anywhere in the app.

Shared-module conversions landed:

- Project-scope capabilities: `RemoteProjectScopeCapabilitySource` (`apps/api/shared/src/core/authz/project-scope-capability/project-scope-capability.remote.ts`) calls `projectInternalReadsContract.projectAccess` and `environmentProjectId` via `PeerReads`.
- BFF ingress config: `apps/api/tier/bff/src/modules/ingress/controllers/ingress-config.controller.ts` validates the ingress token then calls `fleetInternalReadsContract.ingressDynamicConfig` (new fleet op, handler in the fleet internal-reads controller using `TraefikIngressConfigService.buildDynamicConfig`); the BFF no longer imports `TraefikCoreModule` or Traefik modules.
- Platform config, app instances and events: `PlatformConfigService` and `AppInstanceService` (platform-ingress) require `PlatformControlStore` only (no direct platform DB fallback); `CoreEventLogRepository` / `CoreEventStreamRepository` (events) use `PlatformControlStore` only. The DB-less BFF always uses the remote platform store through orchestrator platform contracts.
- Reachability: `CoreReachabilityModule` is removed from `CoreInitializationModule` and BFF `SetupModule`; the BFF graph no longer contains the DB implementation `node-network-config.repository.local.ts` (only the token/shape file is reachable through mesh-node's optional injection, with no SQL); `platform-routes-source` already uses peer reads.

BFF static runtime closure (zero DB modules):

- Auth/authz use `RemoteAuthModule` and `RoleCatalogueRemoteModule`; setup/projection and platform-ingress helpers are DB-free.
- Platform config, app instances and event access use BFF-local `remotePlatformConfigStore` and orchestrator platform contracts.
- `bff-table-access.spec.ts` verifies the BFF has no schema imports or table ownership; `check-bff-db-boundary.ts` passes with an empty ledger (`{}`). The BFF has no local database pool; background consumers use contracts. The global pool remains for background outbox in split services.

#### Cross-owner writes

Shared-table FDW is removed. There are no writable foreign tables, writable foreign grants or platform FDW. The three former cross-owner writes go through owning-service internal contracts instead:

| Caller | Owner | Table | Internal contract |
|---|---|---|---|
| `project` import | `runtime` | `service_schedules` | `runtimeInternalContract.importSchedules` |
| `project` import | `fleet` | `github_deployment_rules` | `fleetInternalContract.importDeploymentRules` |
| `runtime` metadata merge | `project` | `services` | `projectInternalContract.mergeServiceMetadata` |

These writes call owning-service peer contracts and are not atomic across services. Project transfer commits its project/service transaction before calling `runtimeInternalContract.importSchedules` and `fleetInternalContract.importDeploymentRules`; runtime/fleet inserts run on peer connections and must see those committed project/service rows. There is no two-phase commit: a peer refusal or transport failure after the local commit fails the import request but does not roll back rows the project transaction already committed; a durable saga/outbox compensation is future work. Runtime's image auto-update merge calls `projectInternalContract.mergeServiceMetadata` after its own metadata calculation and logs a warning and continues on peer failure while project transfer's peer failure propagates.

Auth tables (`session`, `user`, `account`, `apikey`, `passkey`, `verification`) remain identity-owned; the BFF runs `AUTH_PROVIDER=remote` and never accesses them directly.

### Boot verification

`apps/api/shared/src/core/modules/database/global/service-migration-bootstrap.ts` runs in `onModuleInit`:

- A process without `DB_SERVICE` (platform-global control plane, jobs queue) owns no service schema and skips verification; the agent is DB-less and opens no database.
- With `DB_SERVICE` defined, the service must have a committed migration folder; either failure stops the boot.
- With `SERVICE_DB_MIGRATE_ON_BOOT=false` (the default): count `drizzle.__drizzle_migrations` and compare it with the folder size. If fewer are applied, fail closed with `"<N> of <M> applied; the orchestrator owns service migrations (set SERVICE_DB_MIGRATE_ON_BOOT=true to apply at boot)"`.
- With `SERVICE_DB_MIGRATE_ON_BOOT=true`: apply through `applyServiceMigrations` at boot (standalone/dev fallback).

A boot must not serve a half-built schema; the readiness check agrees.

### Readiness

`MigrationsHealthIndicator` in `apps/api/shared/src/server/health/indicators/migrations.indicator.ts` takes an expected count. `HealthModule` builds it with `expectedServiceMigrations({ service })`, so every database service stays down until every migration in its folder is recorded; a process with no `DB_SERVICE` (and the DB-less BFF and agent) has no migration expectation.

## Health first

All five service baselines plus the platform baseline exist. `health` was the first and is the one wired for the probe runner. Health's files:

- `packages/schema/migrations/services/health/20261213140000_0000_baseline/migration.sql` creates `health_check_jobs`, `health_checks` and `service_health_configs` in the current health schema: `health_checks.environment_id`, the current unique constraints, and every current index (including the `service_id` + `environment_id` + `checked_at` composites). There are no foreign keys.
- `packages/schema/src/service/health/index.ts` is the service barrel: the three probe tables, nothing else.
- `packages/schema/src/__tests__/service-migrations.spec.ts` checks the baseline against the declared health schema: columns, types, nullability, indexes, and no `REFERENCES`.

The `identity`, `project`, `runtime`, `fleet` and `platform` baselines were generated from the migrated schemas, restricted to owned/written tables, with cross-service FKs removed and the outbox infrastructure appended. Probe readers are contract-only. `packages/contracts/health/modules/health/internal.ts` declares the peer-only `healthInternalContract` (`history`, `latest`, `analytics`, `slo`); every caller signs a system-actor claim addressed to `health` with `healthInternalToken`. The BFF service-health history repository, service catalog (`latest`), platform metrics (`slo`) and identity analytics call it through the service client's system-actor binding. `TABLE_OWNERSHIP` records no external readers of the probe tables.

## Authorization catalogue

Each non-identity database service has its own database and therefore no `roles` / `authz_*` tables; the stateless BFF has no tables at all. The authz path is:

- `RemotePermissionStore` (`apps/api/shared/src/core/authz/remote-permission-store.ts`) reads identity's snapshot. Decisions still come from the installed snapshot, never a network call per check. It refuses an empty catalogue and an epoch that goes backwards, so a bad refresh keeps the previous snapshot rather than denying everything.
- `resolveRoleCatalogueSource` / `selectPermissionStore` (`apps/api/shared/src/core/authz/permission-store-source.ts`) pick the store. `auto` resolves to `identity` for every non-identity service process and `database` for identity; the DB-less agent uses `RoleCatalogueRemoteModule` directly. An explicit `database` on a non-identity service fails the boot, naming the contradiction. An explicit `identity` fails the boot without the service client (`ServiceClientModule.forRoot()`) or the platform secret.
- `identityCatalogueFetcher` (`apps/api/shared/src/core/authz/identity-catalogue-fetcher.ts`) signs a fresh system-actor claim on every call, with `aud: 'identity'`; a cached claim would expire. It refuses a missing platform secret.
- `authzCatalogueContract` in `packages/contracts/identity/modules/authz-catalogue` is deliberately **not** part of `identityContract`: that router is the BFF-delegated public edge, and this procedure is peer-only. A peer binds the catalogue contract directly.
- Identity's `AuthzCatalogueController` serves the snapshot through `requireSystemActor('identity')` and `accessDelegated`; reaching the port without a signed claim addressed to identity is refused.
- Every non-identity service imports a role-catalogue module (`RoleCatalogueModule` for the non-identity service processes; `RoleCatalogueRemoteModule` for the BFF and the DB-less agent) and `ServiceClientModule.forRoot()` so the catalogue reaches identity. `RoleCatalogueRefresher` keeps the 30 s tick (`SEC-055`). A failed refresh keeps the previous snapshot.

## Rollout rules

1. **Split is mandatory, not a toggle.** There is no `shared` mode, no `SERVICE_DB_MODE`/`SERVICE_DB_<SVC>_MODE`/`PLATFORM_DB_MODE` runtime behavior, and no per-service rollout selector. Every deployment provisions the five service databases (`identity_db`, `project_db`, `runtime_db`, `fleet_db`, `health_db`) and `platform_db`. The BFF receives no DB credentials.
2. **Select with `DB_SERVICES`.** It and `SPLIT_READY_SERVICES` are the single catalog; the orchestrator's ensure/migrate loop and each container's `DB_SERVICE` must agree. Do not maintain a second list.
3. **Create the roles and databases first, with explicit per-service credentials.** `ensureServiceDatabase` creates `<svc>` with `SERVICE_DB_<SVC>_PASSWORD` and `<svc>_db` owned by it, converging the password on every run. The orchestrator holds all five (`SERVICE_DB_{IDENTITY,PROJECT,RUNTIME,FLEET,HEALTH}_PASSWORD`) and `PLATFORM_DB_PASSWORD` (or explicit URLs). Production enforces the 32-character secret floor; there is no default password.
4. **Migrate before starting the service.** Run `applyServiceMigrations` against the service URL (the orchestrator's `migrate` does this). A service boot verifies the applied count; it does not migrate unless `SERVICE_DB_MIGRATE_ON_BOOT=true` (standalone/dev fallback only).
5. **Give each container only its own values.** A database-backed service container gets `DB_SERVICE=<svc>` plus its own `SERVICE_DB_URL`/`SERVICE_DB_PASSWORD` (or explicit per-service URL). The BFF gets no DB credentials at all (no `DB_SERVICE`, `SERVICE_DB_*` or `PLATFORM_DB_*`). Database-backed tier apps/workers also get `PLATFORM_DB_URL`/`PLATFORM_DB_PASSWORD` for their platform handle. Only the orchestrator receives all `SERVICE_DB_<SVC>_*` values and the platform credentials.
6. **Rollback is backup/PITR/backup, not a mode switch.** There is no shared-database fallback to toggle back to and no cutover tool. Restore the affected owner database from a verified backup/PITR; rows written only to a split database need an explicit copy-back if that is the chosen recovery source.
7. **Keep `ROLE_CATALOGUE_SOURCE=auto`.** Never set `database` on a non-identity service; it fails boot by design. The in-tree provisioner pins `identity` for non-identity service processes when needed, equivalent to what `auto` derives.

## Done

- [x] Mandatory database-per-service for the five services (`identity`, `project`, `runtime`, `fleet`, `health`) plus mandatory `platform_db` (role `platform`); the BFF is stateless with no DB credentials; per-service URL resolver and explicit credential surface (`SERVICE_DB_<SVC>_PASSWORD`/`_URL`; `PLATFORM_DB_PASSWORD`/`_URL`).
- [x] Mode-variable cleanup: no shared mode or per-service/platform mode env in compose, env examples, provisioner or runtime routing. Env schema ignores legacy mode env vars.
- [x] Process URL precedence with `service` / `managed` / `snapshot` origins and eager split-service validation; global database only for durable job queue and orchestrator platform-global control ops; agent is DB-less.
- [x] Per-service migration layout, resolvers, drizzle config, and `db:service:generate` / `db:service:push`; the single global ops baseline creates only job queue enums/tables/indexes (no app/service/platform tables, FKs, seeds, functions or triggers); platform baseline + seeds authoritative.
- [x] Executor with transaction-scoped advisory lock (`withMigrationLock` on Effect `GlobalDatabase`), `applyServiceMigrations`, and applied-count helper (`appliedServiceMigrations`); service-release admin provisioning uses scoped Effect `PgClient`/`SqlClient`.
- [x] Verify-only service boot plus `SERVICE_DB_MIGRATE_ON_BOOT` opt-in in `ServiceMigrationBootstrap`; readiness expected count via `expectedServiceMigrations` (no mode selector, no shared "at least one applied" rule).
- [x] Baselines for every service and platform; `TABLE_OWNERSHIP` / barrels / `service-barrels.spec.ts` ownership enforcement.
- [x] Authz catalogue path: `RemotePermissionStore`, source selection, fetcher, peer-only contract, identity controller, and all non-identity apps' service-client wiring.
- [x] Probe-table reader switch: peer-only `healthInternalContract`, system-actor callers in the BFF and identity, notification `payload.alertConfig` path. No external readers of `health_checks` / `health_check_jobs` / `service_health_configs` remain.
- [x] D3 (2026-12-18): BFF platform-audit/compliance migrated to orchestrator platform + identity governance contracts; BFF notification/alert/on-call/email screens migrated to `identityNotificationsInternalContract`; shared notifications remain identity-local; `FDW_READER_PASSWORD_ENV` removed; ownership registry/tests updated. (The then-kept planner/convergence was deleted in the subsequent shared-module conversion.)
- [x] Platform physical split now mandatory: `platform_db` provisioning/baseline/seeds authoritative, `PlatformDatabasePort` always a dedicated lazy pool, no prune and no shared-mode fallback, compose/env wiring explicit for the five services and platform; the BFF has no DB credentials.
- [x] BFF static runtime closure has zero DB modules: `RemoteAuthModule`, `RoleCatalogueRemoteModule`, BFF-local `remotePlatformConfigStore`/orchestrator platform contracts, DB-free setup/projection and DB-free platform-ingress helpers; `check-bff-db-boundary.ts` passes with an empty ledger (`{}`).
- [x] No cutover surface: `service-database-cutover.ts`/service/specs/integration, controller, platform-host wiring, orchestrator `serviceDatabaseCutover`/`finalize`/`rollback` contract ops, authz entries, `service-database-url.ts`/spec and cutover scripts are deleted; `postgres_fdw` is removed from the app.
- [x] Fresh topology integration proofs: `service-database-five-db.integration.spec.ts` (global job-queue-only + five service DBs + platform, zero foreign objects), `service-database-platform.integration.spec.ts` (fresh platform_db 15 tables/seeds/trigger/writable, global job-queue-only, no plan FKs), and `split-e2e.integration.spec.ts` (five services + BFF, fresh owner-DB seeds, zero FDW, no cutover/finalize).
- [x] Five-process split-DB live boot proof (`service-database-five-process.integration.spec.ts`): identity, project, runtime, fleet and health boot as child processes while the five service DBs plus `platform_db` are provisioned/migrated; historical split-five-process evidence, with BFF boot covered by `split-e2e`.
- [x] This document.

## Not done

- [ ] Full compose/Swarm deployment proof under the mandatory five-service + platform topology. The five-process spec uses local child processes and fixed ports; split-e2e adds the BFF but neither boots compose, Swarm, an orchestrator platform host, setup, node-agent or mesh.
- [ ] Cross-process user auth/session flow under split. Identity local-auth boot and a DB-backed email check are proven; session/cookie cross-process introspection is not exercised end to end.
- [ ] Real service discovery and peer role-catalogue refresh under split. The child-process specs have no `svc-identity` DNS, so catalogue refresh failures are caught/warned and boot continues.
- [ ] Real Redis and background business workflows under split. The Redis stub only satisfies TCP preflight; fleet/runtime loops boot with Swarm/Docker mutations and `AgentRollout` off, and business workflows are not exercised.
- [ ] Replica policy: platform-config schema, orchestrator reconciler, and web UI. Only the boot-default URL list exists.
- [ ] No orchestrator platform-host boot exists in these specs, so live platform contract calls are not proven there; fail-closed remote behavior is documented by code. A platform-host boot test is a follow-up.

## Live boot proof (five processes, split databases)

`apps/api/tier/orchestrator/src/modules/service-release/service-database-five-process.integration.spec.ts` boots five real `bun --bun src/main.ts` child processes (`identity` 3102, `project` 3103, `runtime` 3105, `fleet` 3104, `health` 3101) against the fresh mandatory topology on local pg-test Postgres: a scratch global ops database (job-queue-only), the five canonical `<svc>_db` databases, and `platform_db`; real global ops baseline migrations, `ServiceDatabaseProvisioner` ensure/migrate for all five services, `platformDatabase()` for platform baseline/seeds, one seeded `identity_db` user, assertions that zero foreign servers/tables exist in every scratch database, temp `node-secrets` projection files read via `NODE_CONFIG_SOURCE=prefer`, and a Redis TCP stub for preflight. Identity spawns first with local auth (`AUTH_PROVIDER=local`, Better Auth from the projected platform secret); the other four use `AUTH_PROVIDER=remote` and `AUTH_SERVICE_URL=http://127.0.0.1:3102`. This spec does not spawn the BFF process; `split-e2e` covers BFF boot. This is historical split-five-process evidence; earlier recorded runs predate the mandatory BFF/platform cleanup.

It asserts:

- all five return `/health` 200 and `/health/ready` 200 `{ status: 'ready' }` and stay alive after a 1 s settle (no crash loop);
- all five log the split pool line (`Own database for <svc> — pool URL from env`; historical runs logged the old `SERVICE_DB_MODE=split` suffix);
- `pg_stat_activity` shows each service holding a live connection to its own `<svc>_db` as its own scratch role, and each canonical `drizzle.__drizzle_migrations` count equals `listServiceMigrations(svc).length`;
- DB-backed HTTP: identity `GET /user/check/email?email=...` returns `{ exists: true }` for a user seeded only in `identity_db` and `{ exists: false }` for a missing one; anonymous `GET /projects` on project returns 401;
- cleanup drops the scratch databases/roles, kills the children and leaves no temp directories or ports behind.

Run from `apps/api/tier/orchestrator`:

```bash
DEPLOYER_TEST_DATABASE_URL=postgresql://deployer:deployer@127.0.0.1:5432/deployer bun --bun vitest run src/modules/service-release/service-database-five-process.integration.spec.ts
```

Needs Postgres 16 on `127.0.0.1:5432`, ports 3101-3105 free, and canonical `<svc>_db` databases absent. Historical validation: 1 test, 91.21 s, recorded before the mandatory BFF/platform and fresh-topology rewrite.

Not proven by this spec:

- no BFF process, orchestrator platform host, setup, node-agent, mesh, compose or Swarm (BFF boot is covered by `split-e2e`);
- fixed ports and no real service DNS (`svc-identity`), so peer role-catalogue HTTP refresh is not proven (failures are caught/warned and boot continues);
- no user session/cookie cross-process auth introspection flow;
- `node_config` `setupState='not_started'`, so fleet/runtime Swarm/Docker mutations and `AgentRollout` stay off; runtime/fleet background loops boot but business workflows are not exercised;
- Redis stub only satisfies TCP preflight (no PING/commands);
- the historical recorded run predates mandatory `platform_db`; the current spec starts fresh with a global ops DB holding only `job_queue_*` tables, the five service DBs and `platform_db`, zero foreign objects and no mode env.

## Known caveats

- `drizzle-kit` 0.31 cannot emit the `drizzle-orm` 1.0-rc folder-per-migration format that the runtime reads (`<timestamp>_<tag>/migration.sql`). Migrations are hand-written until the kit is upgraded; `db:service:generate` exists but is not the normal path yet.
- Test configs resolve workspace packages to source (`workspaceSourceAliases`), while package builds resolve `dist`. A cross-package type-check after changing `@deployer/env` or `@deployer/schema` must rebuild those packages first.
- `ServiceMigrationBootstrap` supports `SERVICE_DB_MIGRATE_ON_BOOT`; `GlobalDatabaseModule` passes the validated env value into its factory, so the opt-in is wired. It remains a standalone/dev fallback, not the compose/swarm path.
