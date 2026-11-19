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

## Next
1. Wire `RemotePermissionStore` + `identityCatalogueFetcher` into `RoleCatalogueModule` for every service except identity.
2. Per-service pools replacing the shared `GlobalDatabaseModule` provider; per-service preflight and migrations.
3. Replace each `SHARED_TABLES` read; data-move script with row-count verification; rollback runbook.
4. Replica policy: platform-config schema, orchestrator reconciler, web settings page.

## Known tooling caveats
- `drizzle-kit` 0.31 cannot run against `drizzle-orm` 1.0-rc (folder-per-migration format): migrations are written by hand until it is upgraded.
- `@deployer/auth` fails its declaration build (TS2883) on this branch tip; unrelated to this work.
