# Split-stack e2e

> **Status:** mandatory split topology. The five database services (`identity`,
> `project`, `runtime`, `fleet`, `health`) each own `<svc>_db`/role `<svc>`,
> and platform data lives only in `platform_db` (role `platform`). The BFF is
> stateless: no database, no `DB_SERVICE`, no service/platform DB credentials;
> it uses remote auth and signed contracts. There is no shared mode, no mode
> env (`SERVICE_DB_MODE`, `SERVICE_DB_<SVC>_MODE`, `PLATFORM_DB_MODE`), no
> cutover surface and no `postgres_fdw`. Credentials are explicit per service
> (`SERVICE_DB_<SVC>_PASSWORD`/`_URL` for the five services) and platform
> (`PLATFORM_DB_PASSWORD`/`_URL`); production enforces 32-character floors.
>
> The global database holds only the durable job queue (`svc-jobs`:
> `job_queue_jobs`, `job_queue_dead_letters`, `job_queue_schedules`, their
> enums and indexes) and orchestrator platform-global control ops (advisory
> locks, restart bootstrap, global ops). Its whole schema is the single
> `packages/schema/migrations/global/20261222000000_0000_global_ops_baseline/migration.sql`.
> All application, service and platform data live in the owning databases; the
> platform baseline (`packages/schema/migrations/services/platform`) plus its
> seeds are authoritative. Fresh installs need no prune and no cutover.
>
> The split e2e harness exists; full compose/Swarm deployment under the
> mandatory topology remains unproven. See
> [database-per-service.md](./database-per-service.md) for ownership, peer
> reads, configuration and migration context.

## No cutover

The `service-database-cutover` surface is deleted: the tool and service class,
specs/integration, controller and platform-host wiring, orchestrator contract
actions `serviceDatabaseCutover`/`finalize`/`rollback`, authz declarations,
`service-database-url.ts` and its spec, and cutover tests/scripts. There is no
cutover tool, no cutover contract action and no pre-mandatory migration path.

Fresh installs provision the topology directly. Rollback is backup/PITR/backup
of the affected owner database, not a mode switch. `postgres_fdw` is gone from
the app entirely; no database has foreign servers or foreign tables.

## Fresh topology

- **Global ops DB:** only `job_queue_jobs`, `job_queue_dead_letters`,
  `job_queue_schedules`, the `job_queue_status`,
  `job_queue_dead_letter_reason` and `job_queue_schedule_kind` enums, and their
  indexes. No app/service/platform tables, FKs, seeds, functions or triggers.
  Orchestrator platform-global control ops (advisory locks, restart bootstrap
  and global ops) use this database.
- **Five service DBs:** `identity_db`/`identity`, `project_db`/`project`,
  `runtime_db`/`runtime`, `fleet_db`/`fleet`, `health_db`/`health`. Each owns
  its tables, has no platform tables and no cross-service FKs. Cross-owner
  reads use peer read contracts (`PeerReads` / internal reads contracts) or
  owning-service internal contracts.
- **BFF:** stateless, owns no database or tables and receives no DB credentials
  (no `DB_SERVICE`, `SERVICE_DB_*` or `PLATFORM_DB_*`). It uses remote auth
  (`AUTH_PROVIDER=remote` + `AUTH_SERVICE_URL`), node projection and signed
  peer/platform contracts.
- **`platform_db` (role `platform`):** all 15 platform tables, baseline +
  seeds, writable, with no `platform_plans` FKs outside the platform schema.
  Provisioned and migrated by orchestrator `platformDatabase()` from
  `PLATFORM_DB_PASSWORD` or an explicit `PLATFORM_DB_URL`.
- **Processes and migrations:** the orchestrator is the single migrator for the
  five service databases and `platform_db`; service boot verifies its own
  applied count and fails closed if behind (`SERVICE_DB_MIGRATE_ON_BOOT=true`
  is the standalone/dev opt-in). Orchestrator restart bootstrap applies the
  global ops baseline and seeds the default admin into `identity_db`. Setup
  local-init/fresh install applies the global ops baseline, provisions and
  migrates the five service databases and `platform_db` and seeds the admin into
  `identity_db`.
- **Agent:** DB-less. It uses `ProjectionNodeSecretsModule`,
  `RemoteAuthModule`, `RoleCatalogueRemoteModule` and
  `RemoteProjectScopeCapabilitySource` over `PeerReads`; it has no
  `DatabaseModule` or global database.

## Harness and CI

`scripts/e2e/split-stack-e2e.sh [--keep] [spec ...]`:

- If `DEPLOYER_TEST_DATABASE_URL` is set, uses it without starting Docker and
  logs it with credentials masked.
- Otherwise starts `postgres:16-alpine` as container `deployer-split-e2e-pg`
  (overrides: `SPLIT_E2E_PG_NAME`, `SPLIT_E2E_PG_PORT`, default port `55436`;
  `SPLIT_E2E_KEEP=1` or `--keep` keeps it), waits up to 60s for `pg_isready`,
  and traps exit cleanup to remove the container unless kept.
- Default specs in one `bun --bun vitest run --no-file-parallelism` invocation:
  `service-database-five-db.integration.spec.ts`,
  `service-database-five-process.integration.spec.ts`,
  `service-database-platform.integration.spec.ts`, and
  `split-e2e.integration.spec.ts`. Extra args override the spec list.

`.github/workflows/ci.yml` job `split-e2e`:

- runs when `github.event_name != 'pull_request'` (pushes to `main` or
  `rewrite-v3`, the nightly schedule, or `workflow_dispatch`);
- `blacksmith-2vcpu-ubuntu-2604`, timeout 35 minutes, setup-bun with
  `frozen-lockfile: true`, then `bash scripts/e2e/split-stack-e2e.sh`;
- the script is included in the `infra` job's shellcheck step.

## Integration specs

All split integration specs are fresh-only; none uses a cutover, finalize,
rollback or shared mode.

- `service-database-five-db.integration.spec.ts`: real PG16 database layer.
  Creates a scratch global ops DB, five service DBs and `platform_db`; applies
  the real global ops baseline; runs `ServiceDatabaseProvisioner.live`
  ensure+migrate for all five services and `platformDatabase()` for platform.
  Asserts global has only the three `job_queue_*` tables with no
  platform/service tables and no `platform_plans` FKs; platform has all 15
  tables, committed seeds and is writable; every service DB owns its tables and
  holds no platform tables; zero foreign servers/tables in every scratch DB.
- `service-database-platform.integration.spec.ts`: fresh `platform_db`
  provisioning proof. Global ops DB is job-queue-only with no platform tables
  and zero `plan_id` FKs referencing `platform_plans`; `platform_db` gets all
  15 platform tables, baseline seeds (4 plans / 3 retention policies /
  1 `app_config`), the retention trigger and a directly writable schema.
- `service-database-five-process.integration.spec.ts`: child-process boot
  proof. Creates seven scratch DBs (global ops, five service DBs, platform),
  applies the global ops baseline, provisions/migrates all five services and
  platform, seeds one `identity_db` user, and asserts zero foreign
  servers/tables. Boots only the five tier service processes (identity,
  project, runtime, fleet, health); BFF boot is covered by `split-e2e`. This is
  the historical five-process split-DB evidence; earlier recorded runs predate
  the mandatory BFF/platform cleanup.
- `split-e2e.integration.spec.ts`: seeds identity and health rows directly in
  their owner DBs; asserts global is job-queue-only, platform has all 15 tables
  + seeds, services have no platform tables, and all databases have zero
  foreign servers/tables (no platform FDW). Boots the five services plus the
  real BFF process (identity first, then the other services, then BFF): each
  database-backed service gets its own DB credentials, while the BFF gets none
  (no `DB_SERVICE`, `SERVICE_DB_*` or `PLATFORM_DB_*`). The non-identity
  services and the BFF run with `AUTH_PROVIDER=remote` + `AUTH_SERVICE_URL`;
  per-process node projection files, temp tsconfigs
  resolving workspace packages from source, and a plain TCP Redis stub. No
  orchestrator platform host is booted: split
  processes construct remote `PlatformControlStore` lazily, platform-control
  contracts are not exercised and fail closed while the host is unreachable.
  Harness-only `testing/split-e2e-preload.ts` rewrites `fetch` only for known
  `svc-<service>` hostnames to `127.0.0.1` on their catalog ports. Real HTTP
  probes cover identity `GET /user/check/email` (`true`/`false`), BFF
  `/health` + `/health/ready`, BFF `/health/platform` fan-out with all five
  services healthy, BFF anonymous `GET /projects` -> 401, direct project
  anonymous `GET /projects` -> 401, and readiness probes plus migration counts
  for every service. Cleanup always stops children, closes pools/Redis/temp
  files, restores env and drops only scratch DBs/roles it created.

## Known limitations and next steps

- No orchestrator platform-host boot exists in these specs, so live platform
  contract calls are not proven here; fail-closed remote behavior is documented
  by code. A platform-host boot test is a follow-up.
- Authenticated identity login and BFF `/auth/session` probes are deferred
  until the real remote-auth session flow is exercised end to end against
  `identity_db`.
- The BFF `svc-*` DNS rewrite is test-harness-only, not a runtime feature.
- Full compose/Swarm deployment under the mandatory topology remains unproven,
  as do the replica policy and replica reconciler.
- No cross-database advisory lock or two-phase commit; the control-plane
  advisory lock stays on the global pool while platform rows live in
  `platform_db`.
- Project/service repository `platformPlans` join fallbacks remain when
  `PlatformControlStore` is absent (production modules always provide the
  store).
- `schema_version` and `seed_version` have no seed rows.
- Mandatory split is the only topology (five service DBs,
  plus `platform_db`; no shared/mode env, no cutover). Global migrations are the
  job-queue ops baseline only; the platform baseline + seeds are authoritative.
  See [database-per-service.md](./database-per-service.md).
