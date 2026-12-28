# Service release versions

> **Status:** the release model and the orchestrator's per-service upgrade path are implemented. All five database services (`identity`, `project`, `runtime`, `fleet`, `health`) have a service migration baseline and are listed in `DB_SERVICES`/`SPLIT_READY_SERVICES`; the BFF is stateless with no database; platform has its own baseline + seeds in mandatory `platform_db`. Split is mandatory: there is no shared mode, no platform or shared-table FDW, and no cutover.

## Two version axes

The deployer has **one release version** and **one version per service image**:

| Fact                                          | Where it lives                                                               |
| --------------------------------------------- | ---------------------------------------------------------------------------- |
| The deployer release actually deployed        | `deployed_release.release_version` (local SQLite, one row)                   |
| The version of each service actually deployed | `deployed_release.services_json` (`{name, version, image}[]`)                |
| The version a release manifest asks for       | `release.version` plus each image's optional `version`                       |
| The version a plan targets                    | `upgrade_run.services_json` (`{name, version, image, migration?}[]`)          |
| The snapshot to roll back to                  | `upgrade_run.previous_services_json`                                         |

### Manifest

Every entry in the signed manifest's `images` map may carry `version`. When it is absent, the image inherits `release.version`; `imageVersion(images, key, releaseVersion)` is the one place that resolves it.

`toComposeRelease` writes the resolved values to the existing image variables and to one version variable per service:

```text
DEPLOYER_SVC_HEALTH_IMAGE / DEPLOYER_SVC_HEALTH_VERSION
DEPLOYER_SVC_IDENTITY_IMAGE / DEPLOYER_SVC_IDENTITY_VERSION
DEPLOYER_SVC_PROJECT_IMAGE / DEPLOYER_SVC_PROJECT_VERSION
DEPLOYER_SVC_FLEET_IMAGE / DEPLOYER_SVC_FLEET_VERSION
DEPLOYER_SVC_RUNTIME_IMAGE / DEPLOYER_SVC_RUNTIME_VERSION
DEPLOYER_BFF_IMAGE / DEPLOYER_BFF_VERSION
DEPLOYER_SVC_ORCHESTRATOR_IMAGE / DEPLOYER_SVC_ORCHESTRATOR_VERSION
DEPLOYER_RELEASE_VERSION
```

A release with divergent versions is produced by repeating `--image-version`:

```bash
bun --bun scripts/release-manifest.ts \
  --version 1.5.0 --image-version bff=1.5.0 --image-version health=1.4.3 ...
```

`PLATFORM_SERVICE_CATALOG` in `@deployer/release` is the single ordered list of upgradeable services (image key, version variable, whether it owns a database, whether the orchestrator schedules it). A service outside that list (`setup`, `web`, `doc`, `nodeAgent`, `scannerRunner`) is not an orchestrator upgrade target; those images still travel in the manifest and Compose vars.

## What the orchestrator records

`packages/schema/src/local/deployed-release.ts` adds a one-row table:

```text
deployed_release(key='current', release_version, services_json, updated_at)
```

It is written by setup completion when an install first becomes `setup_done`, by the orchestrator's first configured boot if the row is missing, and by a successful upgrade or rollback. It is never derived from `docker inspect` at read time.

The upgrade journal keeps the plan across the orchestrator container replacement:

```text
upgrade_run.services_json           -- target services, including `migration`
upgrade_run.previous_services_json  -- snapshot to restore on rollback
```

Old rows (no `services_json`) are still readable: the coordinator derives services from `images_json` and falls back to the ambient selection only for those rows.

## Plan

`UpgradeCoordinator.plan`:

1. Reads the recorded `deployed_release` (or seeds from env on a node that predates it).
2. Merges the supplied image map over the recorded snapshot:
    - a full manifest names every service it wants to change;
    - a one-service plan names one image and leaves every other service exactly where it is;
    - a service already on the same version **and** image is omitted from `services`;
    - a target version lower than the recorded one is refused (`UPGRADE_VERSION_DOWNGRADE`);
    - an unknown/duplicate/blank image is refused before writing a row.
3. Resolves each service's target version from its image (`version`, else `release.version`).
4. Records the target `services` and the complete `previous` snapshot.
5. Records `migration` (latest directory name) only for a **changed** service that owns a database (all five service DBs; platform is migrated separately by the orchestrator).

A full no-op plan is valid: `services` is empty and nothing is touched.

## Apply

The CLI still replaces the orchestrator image under a hold. `apply` only enforces the running-version gate when the plan actually targets the orchestrator, so a service-only upgrade does not require a fake orchestrator swap.

### Swarm

Services roll in catalog order (`health`, `identity`, `project`, `fleet`, `runtime`, `bff`; the orchestrator is not scheduled by the provisioner).

For each target:

1. Create its role/database (`ensure`) and apply that service's migrations (`migrate`) **before** scheduling the image. Platform's `ensure` + `migrate` (baseline + seeds) runs unconditionally before the tier roll.
2. Build the provisioner's image and version overrides by **pinning every scheduled service to the snapshot**, then replacing only the target. This matters because after the CLI swap the orchestrator's ambient env names the target image for every service; a partial override would roll the whole tier on the first call.
3. Converge the tier (idempotent), health-gate the one service.
4. Merge that service into the deployed snapshot and save it. A partial rollout therefore reports the previous release version with a mixed service set — never a false “new release deployed”.
5. After every target is healthy, roll the node agent, stamp `node_config`, and write the target release version with the completed service set.

### Compose

The CLI owns the container replacement, so the coordinator does not schedule images. It still runs `ensure` + `migrate` for every target database service and platform first, health-gates the whole tier, and then writes the snapshot once.

### Rollback

`rollback` reconverges the services from `previous_services_json`, again pinning every service and replacing one at a time. Migrations are **forward-only**: rollback ensures the database exists but never reverses DDL, and says so in its detail. A rollback that fails partway leaves a truthful mixed snapshot. Database rollback beyond that is backup/PITR/backup of the owner database, not a mode switch; there is no cutover.

## Migration ownership

The orchestrator is the single writer of service databases in compose/swarm:

- **Boot:** `ServiceDatabaseBootstrap` runs from `onApplicationBootstrap`, after the node is configured and before the gate can open. It seeds the deployed release, then creates roles/databases and applies migrations in catalog order, including mandatory `platform_db` provisioning/baseline/seeds. A configured node with no admin database URL fails the boot; an unconfigured node is a no-op because setup owns first provisioning. Orchestrator restart bootstrap applies the global ops baseline and seeds the default admin into `identity_db`.
- **Fresh install:** setup local-init/fresh install applies the global ops baseline, provisions and migrates the five service databases and `platform_db` and seeds the admin into `identity_db`.
- **Upgrade:** the per-service `ensure` + `migrate` above runs before the image roll; `platform_db` ensure/migrate runs unconditionally before the tier roll.
- **Service boot:** `ServiceMigrationBootstrap` verifies `drizzle.__drizzle_migrations` against the service's folder and fails closed if behind. `SERVICE_DB_MIGRATE_ON_BOOT=true` is the explicit standalone/dev fallback that applies at boot; it is off by default.

The migration executor is shared (`@deployer/shared/core/modules/database/migrations/service-migrations`): transaction-scoped advisory lock, drizzle migrator, SQLSTATE classification. Global migrations are the single ops baseline (`20261222000000_0000_global_ops_baseline`) creating only the durable job queue enums/tables/indexes — no app/service/platform tables, FKs, seeds, functions or triggers. Per-service baselines for the five database services and the platform baseline + seeds own all application data. Role/database creation and quoting live in the orchestrator's `service-release/service-database.ts`; passwords are never logged.

## Limits

- All five database services (`identity`, `project`, `runtime`, `fleet`, `health`) have baselines (generated from the real migrated schema, cross-service FKs stripped, outbox infrastructure included) and are listed in `DB_SERVICES`/`SPLIT_READY_SERVICES`; the BFF is stateless with no database; platform has its own baseline + seeds in `platform_db`. Split is mandatory; there is no shared mode, no platform or shared-table FDW and no cutover. `postgres_fdw` is removed entirely (`service-database-fdw.ts`, `service-database-url.ts` and their specs deleted), `SHARED_TABLES` is deleted, and split services read peers through peer read contracts; there are no writable foreign tables. Identity's probe tables have no external readers and are served through `healthInternalContract`, and notifications takes `payload.alertConfig` from the health event. Non-identity apps, including BFF, run `AUTH_PROVIDER=remote` against identity (identity runs local auth).
- Platform-owned tables (`app_config`, event/audit ledgers, leases, all 15 platform tables) live only in mandatory `platform_db` (role `platform`), provisioned and migrated from the platform baseline + seeds. Split services and the BFF reach them through signed system-actor internal contracts: orchestrator platform host (`orchestratorPlatformInternalContract`), identity governance (`identityGovernanceInternalContract`), identity notifications (`identityNotificationsInternalContract`), and fleet app instances. `PlatformControlStore` keeps its local database implementation for platform/owner fallback; split services and the stateless BFF use the remote orchestrator platform contract and fail closed if the host is unreachable. Cross-service writes such as project → runtime/fleet imports and runtime → project `services.metadata` go through internal contracts rather than writable tables.
- No cutover surface remains: `service-database-cutover.ts`/service/specs/integration, controller, platform-host wiring, orchestrator `serviceDatabaseCutover`/`finalize`/`rollback` contract ops, authz entries and scripts are deleted. Fresh provisioning is covered by `service-database-five-db.integration.spec.ts` (global job-queue-only + five service DBs + platform, zero foreign objects), `service-database-platform.integration.spec.ts` (fresh platform_db 15 tables/seeds/trigger/writable, global job-queue-only, no plan FKs), `split-e2e.integration.spec.ts` (five services + BFF, fresh owner-DB seeds, zero FDW) and the historical five-process split-DB boot proof (`service-database-five-process.integration.spec.ts`). Full compose/Swarm deployment, replica policy and orchestrator platform-host boot are not built/proven.
- The BFF/dashboard surface `deployedServices`, per-image versions and plan services; the dashboard names a mixed/partial state. A manifest without per-image `version` still works by inheriting `release.version`.
