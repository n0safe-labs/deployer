# Capacity and accounting

The platform enforces a project's capacity from ONE record: the plan. This page
names the three consumers, so a new limit has a known home instead of becoming a
stored setting nothing reads.

## Plans (`platform_plans`, `projects.plan_id`)

`platform_plans` holds `seats`, `projects`, `services`, `concurrency`,
`deploys_per_month` and `storage_bytes`. The seed in migration 0117 mirrors
`PROJECT_PLAN_CATALOG` in `@deployer/contracts-entities`; `projects.plan_id`
selects a row. A platform administrator moves a project with the
`project.setPlan` procedure (`PUT /projects/:id/plan`); the generic project update
cannot change it.

Enforcement points:

| Entitlement       | Consumer                                                                                                                         |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `seats`           | `ProjectService.inviteCollaborator` (`seats - 1` collaborator rows, the owner occupies one)                                      |
| `projects`        | `ProjectService.createProject` (live projects per owner)                                                                         |
| `services`        | `ServiceService.createService` (plan and `maxServicesPerProject`, lower wins)                                                    |
| `concurrency`     | `DeploymentQueueLifecycle` via the deployment module's `projectLimit` resolver (plan and `maxConcurrentDeployments`, lower wins) |
| `deploysPerMonth` | `deployment.service.ts` preflight via `evaluateDeploymentQuota`                                                                  |
| `storageBytes`    | `projectQuotaFromSettings` + `runners/storage/storage-quota.policy.ts`                                                           |

A refusal is the typed `ProjectEntitlementExceeded` (project paths) or
`RuntimeQuotaExceeded` (deploy paths), carrying the entitlement, limit, used and
requested numbers. `null` means "cannot decide", never zero.

The metering screen (`/settings/metering`) reads the plan, the entitlements and
the current usage from the project list's `plan`/`usage` fields plus the runtime's
measured storage, so the operator sees usage against the ceiling in one place.

## Registry blob GC

The engine sweep removes Docker tags; it does not free registry blobs. The
registry sweep (`POST /registry/gc`, scheduled daily) reads the catalogue, tags
and manifests, collects every image reference still named by a deployment row
(container image, release artifact, promotion source/target, rollback target) and
plans deletions with `planRegistryBlobGc`:

- a manifest referenced by any kept tag/digest is protected;
- an unreferenced manifest is collected only after `retentionDays` (7 by default);
- a blob is deleted only when NO kept manifest references it, so shared layers
  survive.

`dryRun` defaults to `true`; the scheduled run is real and uses the retention
grace. Reclaimed bytes are accumulated in `app_config` under
`registry.gc.reclaim` and shown as "Registry reclaimed" on the metering screen.

## Volume and build-artifact storage

`runners/storage/storage-quota.policy.ts` is the preflight used by the deployment
execution workflow after the artifact is known and before the runner starts. It
checks:

- project measured storage + build-artifact bytes + a new volume's reservation
  against `maxStorageBytes`/the plan;
- service measured storage against `defaultStorageLimit` (an absent value uses
  the platform 10 GiB default, so "not set" is not "unlimited").

The metering collector attributes unlabelled Docker volumes by the platform's
stable names (`deployer-storage-<serviceId>`, `deployer_<id8>_…`) as well as
labels, so the service storage measurement exists for volumes the compose runtime
created. Build-artifact bytes are charged in the preflight from the artifact the
build reports; the screen's storage column remains the measured volume bytes.
