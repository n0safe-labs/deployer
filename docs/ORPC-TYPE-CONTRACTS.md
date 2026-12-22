# ORPC Type Contracts

## Docker contracts (domain-structured, entity-first)

### Added: 2026-04-02

Docker contracts in `packages/contracts/api/modules/docker` are organized by domain:

- `containers/`
- `images/`
- `networks/`
- `volumes/`
- `registries/`
- `stacks/`
- `runtime/`
- `security/`
- `index.ts` (router aggregator + re-exports)

### Contract design rule

For list-style contracts, schemas are derived from canonical top-level entity schemas in `@deployer/contracts-entities` and reduced per use-case via schema derivation (for example `entitySchema.omit({ relations: true })`) rather than redefining ad-hoc contract-only entities.

### Router shape

`packages/contracts/api/modules/docker/index.ts` is now a nested domain router (`containers`, `images`, `networks`, `volumes`, `registries`, `stacks`, `runtime`) with entity-first subgroups for runtime actions, streams, filesystem, and terminal operations.

## Docker container realtime extensions

### Added: 2026-04-03

`containers.ts` now exposes container detail runtime contracts for modal-level tooling:

- Realtime logs: `streamContainerLogs`
- Process list + realtime updates: `listContainerProcesses`, `streamContainerProcesses`
- Process-scoped logs stream: `streamContainerProcessLogs`
- Filesystem operations: `listContainerFiles`, `readContainerFile`, `writeContainerFile`, `deleteContainerPath`, `renameContainerPath`, `createContainerDirectory`
- Bidirectional terminal session APIs: `openContainerTerminalSession`, `streamContainerTerminalSession`, `sendContainerTerminalInput`, `closeContainerTerminalSession`

These contracts are added via the domain router in `modules/docker/index.ts` and keep the same entity-first approach by reusing canonical schemas from `@deployer/contracts-entities` (`dockerContainerLogEntrySchema`, `dockerContainerProcessEntrySchema`, `dockerFileEntrySchema`, `dockerTerminalProfileSchema`).

## Docker container lifecycle mutation contract

### Added: 2026-04-05

`containers.ts` now exposes `runContainerAction` (`POST /docker/containers/runtime/action`) for real operator lifecycle actions:

- `start`
- `stop`
- `restart`
- `pause`
- `unpause`
- `kill`
- `remove`

The contract is wired through `modules/docker/index.ts` and intended for page/modal quick-actions so the web UI executes real runtime mutations instead of queue/simulation placeholders.

## Docker managed vs orphan ownership filters

### Added: 2026-04-06

`containers.ts` list contracts now expose ownership-aware filtering and fields on docker container entities:

- `managedBy` (`deployment_service` | `orphan`)
- `managedDeploymentId`
- `managedServiceId`
- `managedProjectId`

This supports runtime inventory segmentation between deployment/service-managed containers and normal unmanaged/orphan containers while preserving backward compatibility on existing list endpoints (`/docker/containers`, `/docker/containers/linked`).

## Docker server-side grouped container inventory

### Added: 2026-04-06

`containers.ts` now exposes `listContainersGrouped` (`GET /docker/containers/grouped`) so the API handles runtime dedup/grouping semantics:

- shared-socket mirrored duplicates are deduped by real `container.id`
- only true deployment replicas are returned as grouped multi-instance entries
- non-replica/orphan containers remain single-container entries
- diagnostics include shared-daemon detection across mesh nodes (`hasSharedDaemonAcrossNodes`, `sharedDaemonGroups[]`)

The response is a discriminated union list:

- `kind: "single"` with a single `container`
- `kind: "replica_group"` with `containers[]`

This keeps the existing `listContainers` endpoint backward-compatible for other consumers while allowing container inventory UIs to render server-normalized grouping logic.

## Docker image security scan stream contract

### Added: 2026-04-08

The Docker contracts now expose image scan streaming as a domain-first contract key
`docker.images.security.scanning.stream` (`GET /docker/images/security/scanning/stream`) so the UI can follow an active scan in real time.

The stream emits canonical entity events (`dockerImageSecurityScanEventSchema`) with:

- lifecycle stages (`queued`, `pulling-scanner`, `scanning`, `parsing`, `merging`, `completed`, `error`)
- live scanner log lines (`type: "log"`) for Trivy, Grype, and Dive
- per-scanner result snapshots (`scannerResult`) and final merged payload (`scanSummary`, `vulnerabilities`)

This contract is defined in `modules/docker/security/scanning/images/stream.ts`, registered under the nested Docker router in `modules/docker/index.ts`, and consumed by web hooks for live security panels.

### Updated: 2026-04-16

The stream query now supports cache-aware execution controls:

- `forceScan?: boolean` — bypass persisted DB cache and execute scanners immediately.
- `maxCacheAgeMs?: number` — maximum accepted cache age (based on DB `lastUpdated`/`scannedAt`) before re-running scanners.

This enables UI and automation flows to avoid re-running expensive scans on every subscription while keeping a deterministic way to force refresh.

## Docker image security scan history contract

### Added: 2026-12-01

The runtime stores every completed scan in `docker_image_security_scan_history`; its read is exposed as
`docker.images.security.scanning.history` (`GET /docker/images/security/scanning/history`).

- Input: `imageId` (the engine image id), `limit?` (1…100, default 25) and an opaque `cursor?` from the
  previous page.
- Output: `{ items, nextCursor }`. Each row is the stored record: `id`, `imageId`, `scanHash`,
  `scanStatus`, `scannedAt` (the row's `created_at`), the stored `summary` (when it parses) and the
  stored `findings`.
- Newest first, keyset-paged on `(created_at, id)`.
- The read never starts a scan, and a missing scan table answers an empty page (the same tolerance the
  live stream's persisted read has).

The BFF composes it as `fleet.imageScanHistory` for the image-scan panel's History table. The panel's
live `fleet.imageScan` stream is unchanged: history is a separate read, and an empty history is "no
stored scan", never "clean image".

## Service contracts (domain-structured, entity-first)

### Added: 2026-04-08

`packages/contracts/api/modules/service/index.ts` now exposes a nested service router with explicit domain groups:

- `service.crud.{list,findById,create,update,delete}`
- `service.lifecycle.toggleActive`
- `service.dependencies.{list,add,remove}`

The dependency router now also exposes `graph` (the resolved deploy order/waves/gating) and
`update` (requiredness + PROJ-164 target policy). `service.catalog` is a separate list read:
identity plus the nearest `ownership.owner` on the group chain and declared dependency counts,
so a catalog page does not load the full service DTO. Its BFF counterpart is
`services.catalog`, and the BFF also forwards dependency CRUD/graph under
`services.{dependencies,dependencyGraph,addDependency,updateDependency,removeDependency}`.

- `service.streams.query`

This migration keeps existing contract operation files (`list.ts`, `crud.ts`, `stream.ts`) while normalizing consumer access to domain-structured keys in both API controller bindings and web domain endpoints/hooks.

## Contract router architecture normalization

### Added: 2026-04-15

All ORPC module router prefixes are now owned by dedicated `index.ts` router files (no `.prefix(...)` outside `index.ts`), and root composition was simplified to consume module contracts directly.

Key updates:

- `packages/contracts/api/index.ts`
    - `core` and `organization` routing moved from inline composition to dedicated module contracts.
- `packages/contracts/api/modules/core/index.ts`
    - New `coreContract` (`/core`) composes mesh/fleet contracts.
- `packages/contracts/api/modules/organization/index.ts`
    - New `organizationContract` (`/organization`) composes `organizationAdminContract`.
- `packages/contracts/api/modules/organization/admin/index.ts`
    - New admin router (`/admin`) for organization admin endpoints.

Collision fixes completed as part of this normalization:

- `organization.admin.listMembers` now uses `/members` to avoid collision with `listAll`.
- `deployment.streamsList` moved to `/streams`.
- `deployment.streamFindById` moved to `/streams/{id}`.

Validation status:

- Full app contract metadata scan reports `duplicates=0` across method/path pairs.
- `@deployer/contracts-entities` type-check passes.
- Focused API tests for impacted modules pass (`docker`, `organization`, `deployment`).

## Per-service deploy hooks (`DEPLOY-081`)

### Added: 2026-11-18

Two procedures, one on each side of the trigger seam:

- `service.deployHook` (`svc-project`) — `status` (GET), `create` (POST, also rotates)
  and `revoke` (DELETE) on `/services/{serviceId}/deploy-hook`. `create` answers the raw
  token exactly once; `status` answers whether one is configured plus its display prefix.
  Only the token's SHA-256 is stored (`services.deploy_hook_token_hash`).
- `deployment.deployHook` (`svc-runtime`) — `POST /deployments/hooks/{serviceId}?token=…`
  (also `X-Deploy-Hook-Token`). The handler verifies the token in constant time, is
  rate-limited per service and per client, then dispatches through the trigger registry
  (`deploy-hook` source) as the system actor. `?tag=…` is recorded with the deployment.

Both are declared on the same path for different methods, so the method/path pair stays
unique; a wrong and a revoked token answer identically (403).

## Production deployment approvals (`PROJ-089` / `DEPLOY-009`)

### Added: 2026-11-19

Four procedures on `deployment` (`svc-runtime`), exposed through the BFF delegation:

- `deployment.getApproval` — `GET /deployments/{id}/approval`, the request for one attempt
  (or `null` when it was never gated).
- `deployment.listPendingApprovals` — `GET /deployments/approvals/pending?projectId=…`
  (or `?serviceId=…`), the inbox. Two path segments so it is not shadowed by
  `GET /deployments/{id}`.
- `deployment.approve` — `POST /deployments/{id}/approve` (`{ comment?: string }`).
- `deployment.reject` — `POST /deployments/{id}/reject` (`{ reason: string }`).

A production deploy on a project with `requireApprovalForProduction` is created in the new
`awaiting_approval` status with one `deployment_approvals` row; its queue job is written
but parked (`availableAt` sentinel) until approval releases it. Owners and maintainers
decide; the requester cannot approve their own attempt unless they are the project's only
member. Requests expire after 24 h and are settled as `failed` when read or decided.

## Access review security facts

### Added: 2026-12-01

`user.security` (`svc-identity`) — `POST /user/security` with `{ userIds }` (1–100 ids),
answering `{ data: [{ userId, twoFactorEnabled, lastActiveAt }] }`. `twoFactorEnabled` is
the `user.two_factor_enabled` column; `lastActiveAt` is the newest session
`max(coalesce(updated_at, created_at))`, `null` when the account has no session. It needs
`user:list` and the platform-administration rule, like the people list.

The BFF `access.users.list` composes it for the ids on the page and puts
`twoFactorEnabled`/`lastActiveAt` on each `accessUserRow`; a failed read leaves both `null`
and names `security` in `notChecked` rather than rendering a guessed "no MFA".

## Platform database backup contracts

### Added: 2026-12-04

The runtime owns `platformDbBackupContract` (its own router at `/backups`, kept
separate from the declaration-heavy deployment router): `list`, `create`,
`download`, `restore` and `delete`. A backup id is a UUID generated by the
runtime; no procedure accepts a path. `restore` requires `confirm: true` in the
body. The combined `runtimeContract` exposes the router under `backups`.

The BFF publishes its screen-shaped `bffContract.backups` namespace with the
same five procedure names. The BFF controller requires the platform
administrator/operator role; the runtime re-checks it, owns the `pg_dump` /
`pg_restore` containers and the `deployer-db-backups` volume. The `/backups`
console page reads the BFF procedures and sends `confirm: true` only from the
restore confirmation dialog.

## Managed-database safety: restore drills, import jobs, migration policy

### Added: 2026-12-08

Two procedures on the runtime `database` router (published unchanged by the BFF
`databases` namespace):

- `database.backupDrill` — `POST /databases/{id}/backups/drill` with
  `{ executionId?: uuid }`. Omitted drills the newest successful artifact. The
  runtime verifies the recorded SHA-256, decrypts with the node platform secret,
  restores into a generated scratch database on the same managed-database task,
  probes base tables and rows, and drops the scratch database. The result is
  stored on the execution row (`lastDrill` on every execution read), and a failed
  drill is a 409 with the same sentence the row carries.
- `database.importExecutionGet` — `GET /databases/{id}/imports/{executionId}`.
  The durable job read beside `importExecutionList` and the live
  `importExecutionStream`; a reloaded screen shows the terminal row without
  subscribing to a job that no longer changes.

Dump imports accept an optional `idempotencyKey`; a repeated key returns the
first ledger row instead of starting a second Docker load. A job that outlives
its 30-minute budget is interrupted and recorded `failed` with a terminal
sentence, and the next boot releases containers/temp volumes left by a stopped
process.

The service runner config gained two optional release-phase policies:
`preDeploySnapshot` (take a managed-database backup before the migration; a
missing database or failed snapshot aborts before routing) and
`requirePreDeployMigration` (refuse to route when no pre-deploy command is
configured). When either runs, the workflow records `preDeploySnapshot` and a
`rollbackPlan` (schema-migrated flag plus the snapshot restore pointer) in the
deployment metadata before touching routes.

## Release policy, tag/release triggers and config publish

### Added: 2026-12-09

`manifest.releasePolicy.read` / `write` on the project contract
(`GET`/`PUT /projects/{projectId}/services/{serviceId}/release-policy`) carry the
`releasePolicyRecordSchema`: the full policy (mode, branch/tag, schedule,
rules, freeze windows, concurrency, approvals, rollback, hook scripts), a
monotonic `version`, and validation `problems`. Webhook secrets are replaced by
`secretSet` in the view. A write is a full replace; `expectedVersion` makes a
stale editor a conflict.

`configRepo.publishPreview` and `configRepo.publish` are the explicit
write/push/pull-request path. Preview validates the files against the repository
layout and returns a `previewHash`; publish refuses a different hash or a moved
base commit, then commits and pushes. A pull request is a pushed branch plus the
provider's compare URL (`pullRequestUrl`), or `null` when the host has no known
compare shape.

`deploymentRuleEventSchema` gains `release`, `schedule` and `manual`; the rule
contract gains `releasePattern`, a `schedule` object
(`{ kind: 'deploy', cron, timezone, catchUp }`) and read-only `triggerState`
(`lastMatchedAt`, `lastMatchedRef`, `lastDeploymentId`, `lastOutcome`). The rule
evaluator writes the state; the settings screen only reads it.

## I06 fleet setup, schema compatibility and safe-fault game-day contracts

### Added: 2026-12-22

Three `svc-fleet` routers are published under the fleet contract:

- `clusterSetup` (`/cluster-setup`, platform-scoped: rows carry no tenant
  organization and no input accepts an actor/tenant): `getSpec` (`GET /spec`),
  `reviseSpec` (`POST /spec`), `listRevisions` (`GET /revisions`),
  `issueJoinCode` (`POST /join-codes`), `previewJoinCode`
  (`POST /join-codes/preview`), `redeemJoinCode` (`POST /join-codes/redeem`),
  `revokeJoinCode` (`POST /join-codes/revoke`). Spec revisions carry a monotonic
  `revision`, `specHash` and Ed25519 signature; an issued join code is returned
  once as a `v1.<payload>.<signature>` token (only its SHA-256 hash is
  persisted) and preview never consumes it. Reads require `cluster:read`;
  mutations require `cluster:operate` plus the operator platform role
  (`superAdmin`, `admin`, `operator`). Refusals are `CLUSTER_SETUP_REFUSED`
  (424; `{ code, dependency, reason, manualPath }`) and
  `CLUSTER_SETUP_CONFLICT` (409; `{ code, reason, currentRevision? }`, e.g. the
  expected-revision CAS).
- `schemaCompatibility` (`/schema-compatibility`):
  `schemaCompatibilityReport` (`POST /report`),
  `schemaCompatibilityRecomputeConsensus` (`POST /consensus/recompute`),
  `schemaCompatibilityCheckJoin` (`POST /check-join`),
  `schemaCompatibilityCheckReadiness` (`POST /check-readiness`),
  `schemaCompatibilityCheckUpgrade` (`POST /check-upgrade`),
  `schemaCompatibilityMatrix` (`GET /matrix`) and `schemaCompatibilityStatus`
  (`GET /status`). Mutations require the platform `cluster:operate` capability
  and operator role; matrix/status are cluster reads. Missing cluster migration
  state is never healthy: `matrix`/`status` answer
  `{ available: false, reason, dependency, manualPath }`, and join, readiness
  and upgrade refuse with `SCHEMA_COMPATIBILITY_REFUSED` (409;
  `{ code, reason, dependency?, manualPath? }`) using the refusal codes
  `SCHEMA_BEHIND`, `SCHEMA_AHEAD`, `SCHEMA_INCOMPATIBLE` or
  `SCHEMA_STATE_UNKNOWN`.
- `safeFaultDrills` (`/safe-fault-drills`, tenant-scoped: rows and
  list/get/abort/report scoping derive from `currentOrganizationId()`, actor
  from `CurrentActor`): `catalogue` (`GET /catalogue`), `create`
  (`POST /drills`), `start` (`POST /drills/start`), `abort`
  (`POST /drills/abort`), `get` (`GET /drills/get`), `list` (`GET /drills`) and
  `report` (`GET /drills/report`). Reads use `cluster:read`; create/start/abort
  require `cluster:operate` plus the operator platform role. Refusals are
  `SAFE_FAULT_REFUSED` (424;
  `{ code, dependency, reason, manualPath, drillId? }`) and
  `SAFE_FAULT_CONFLICT` (409; `{ code, reason, existingStatus? }`).

The BFF delegation adds screen-shaped namespaces `clusterSetup` under
`/fleet/cluster-setup/*`, `schemaCompatibility` under
`/fleet/schema-compatibility/*` and `safeFaultDrills` under
`/fleet/safe-fault-drills/*`, with the same procedure keys and subpaths. BFF
controllers use `requireAuth` + `accessDelegated`, with the operator role gate
on mutations; the fleet service still owns the rows, tenant/actor derivation
and typed refusals (no actor/tenant in the input). Manual paths: setup
(`docs/feature-wave/I06-integration.md#setup-v2-signed-join-codes`), migration
compatibility (`docs/feature-wave/I06-integration.md#migration-compatibility`)
and game-day drills
(`docs/feature-wave/I06-integration.md#safe-fault-game-day-drills`).
