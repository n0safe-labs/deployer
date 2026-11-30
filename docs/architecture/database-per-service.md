# Database per service

**Status**: in progress on `feat/db-per-service`. Decisions below are made; the per-service switch is not.

## Why
All services (`identity`, `project`, `runtime`, `fleet`, `health`) and the BFF share one Postgres, one 92-table schema and one
pool (`GlobalDatabaseModule`). Ownership is only a lint rule (`docs/qa/api/boundaries.md`), with ~120 `references()` and 9
`SHARED_TABLES` crossing service lines. The goal is physical ownership: a service reaches another's data through a contract
or an event-fed copy, never a query.

This reverses the earlier "one schema package per service" rejection in `boundaries.md`: that decision weighed the cross-owner
FKs; here they are dropped instead (below).

## Decisions
| Topic | Decision |
|---|---|
| Topology | One Postgres server, one database + role per service (`<svc>_db` / `<svc>`). Separate credentials, so a service cannot read another's rows. |
| Rollout | `SERVICE_DB_MODE=shared` (default, global URL) or `split`. One service at a time; nothing changes until a service is switched. See `resolveServiceDbUrl` in `@deployer/env`. |
| Cross-service FKs | Dropped; the column stays as a plain uuid (+ index). Cleanup that a cascade used to do moves to a `<entity>.deleted` event consumer (project already emits `service.deleted`, runtime consumes it). |
| Cross-service reads | Contracts via `ServiceClient`, or event-fed local copies. The 9 `SHARED_TABLES` shrink to none. |
| Auth / roles | Services keep the BFF-signed actor claim. Roles reach non-identity services through `PermissionStore.snapshot()` served by identity (`RemotePermissionStore`), not through the `roles` table. Staleness stays within the documented 30 s (`SEC-055`). No second event-fed role table. |
| Replicas | Per-database read replicas. Count and thresholds (lag, CPU, connections) are edited in the web app and stored in platform config; the orchestrator reconciles them. `SERVICE_DB_<SVC>_REPLICA_URLS` is only the boot default. |

## Trade-offs accepted
- No cross-database transactions or FKs: integrity between services is eventual (sagas, idempotent consumers, orphan sweeps).
- Analytics over other services' history (identity reads deployments/services/projects) needs a read model plus a backfill.
- More to operate: five migration paths, pools, backups and replica sets.

## Done
- Per-service URL / replica resolver (`packages/config/env/src/service-database.ts`).
- `drizzle.config.service.ts` + `db:service:*` scripts (`DB_SERVICE=<svc>`), `src/service/health` barrel.
- Health's cross-service FKs dropped (migration `0062`). Nothing writes the health tables today, so no consumer yet.
- `RemotePermissionStore` (refuses an empty catalogue or an epoch that goes backwards).
- Identity serves the catalogue snapshot to peers: `authzCatalogueContract` (deliberately NOT in `identityContract`, so the BFF does
  not delegate it), `AuthzCatalogueController` (`requireSystemActor('identity')` + `accessDelegated`).
- `identityCatalogueFetcher` (shared): signs a fresh system claim addressed to identity per call and fails without the platform secret.

- `ROLE_CATALOGUE_SOURCE` (`database` default | `identity`, in `apiEnvSchema`): `RoleCatalogueModule` picks its store through
  `selectPermissionStore`. `identity` fails at boot, naming what is missing, if the service client or platform secret is absent.
  Health imports `ServiceClientModule.forRoot()` for it (fleet, project and runtime already did). Set it to `identity` on every
  service but identity when that service gets its own database.

- Per-process pool URL (`resolveProcessDatabaseUrl`, used by `GlobalDatabaseModule`): `SERVICE_DB_MODE=split` + `DB_SERVICE` +
  `SERVICE_DB_PASSWORD` (or `SERVICE_DB_URL`) puts a process on its OWN database; a container holds only its own credentials.
  A split-mode misconfiguration stops the boot with its reason. `shared` (default) is the previous behaviour, unchanged.

### Do NOT set `SERVICE_DB_MODE=split` on a service yet
The mechanism exists, the prerequisites do not. A service on its own database still needs: (1) its tables migrated there (per-service
migrations are not generated yet), (2) its auth path off the shared `user`/`session` tables (the BFF-signed claim, not
Better Auth on the shared pool), and (3) the platform tables the shared core reads (`schema_version`, `app_config`, ...) either
moved or replaced. Until then a split service boots against an empty database.

- Per-service migrations (`packages/nest/schema/migrations/services/<service>`): same `<timestamp>_<tag>/migration.sql` layout as
  the global set, resolved by `serviceMigrationsDir` / `listServiceMigrations` (a name that could leave the folder is refused;
  a service with none says so). `health` has its baseline, taken from the statements of global migration 0005 minus the foreign
  keys. `service-migrations.spec.ts` checks it against `src/service/health` (columns, types, nullability, indexes, no
  `REFERENCES`), so it cannot drift silently. The other four services do not have one yet.

- Migration runner (`applyServiceMigrations`, `ServiceMigrationBootstrap`): in `split` mode a service applies
  `migrations/services/<DB_SERVICE>` to its OWN database in `onModuleInit` (a failure fails the boot), under a blocking,
  transaction-scoped advisory lock so two replicas never race and the loser waits instead of serving a half-built schema.
  A split service with no committed migration refuses to boot. `shared` mode does nothing, as before.
- Readiness: the `migrations` indicator takes an expected count (`expectedServiceMigrations`) and stays down until every migration
  of the service's folder is applied; the shared database keeps "at least one applied".

## Next
1. Baselines for identity, project, runtime and fleet. A hand-derived baseline is checked by the same spec; generating them with
   `drizzle-kit generate` (`db:service:generate`) needs the `drizzle-kit` upgrade to the build that matches `drizzle-orm` 1.0.
   Splitting the 83-migration global history by table owner was rejected: 47 enum types, 13 `DO` blocks and data fixes make a
   replay-split fragile and unverifiable without a database.
2. BFF: it does not use the shared `ServiceClient` (it has its own registry) and reads identity-owned session tables for
   authentication, so it stays on `database` until its auth path is split. Decide that with the auth work, not here.
3. Auth path off the shared `user`/`session` tables for the services (the BFF-signed claim), and the platform tables the shared core reads.
4. Replace each `SHARED_TABLES` read; data-move script with row-count verification; rollback runbook.
5. Compose/orchestrator: create the databases and roles on the Postgres server and set `DB_SERVICE` / `SERVICE_DB_*` per container.
6. Replica policy: platform-config schema, orchestrator reconciler, web settings page.

## Known tooling caveats
- `drizzle-kit` 0.31 cannot run against `drizzle-orm` 1.0-rc (folder-per-migration format): migrations are written by hand until it is upgraded.
- `@deployer/auth` fails its declaration build (TS2883) on this branch tip; unrelated to this work.
