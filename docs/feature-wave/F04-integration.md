# F04 integration — fleet operations history & image-scan lifecycle

Bundle: **F04** (feature 1 fleet task/task-event history + service provenance; feature 2
fleet-wide node-tagged engine/network event log; feature 3 image-scan lifecycle ops).

Worktree: `/Users/mathis/.local/share/opencode/worktree/fwave`, branch `fwave`, HEAD includes
F00 roadmap. No worker or manager committed or pushed. Other managers' files were not touched.

Migration slots claimed: **0248, 0249, 0250** (all three used; timestamps
`20261216000900_0248_fleet_task_history`, `20261216001000_0249_runtime_event_node_log`,
`20261216001100_0250_image_scan_lifecycle`). Slots 0245–0247 belong to F03 and were left alone.

## What is real

### 1. Persisted fleet-wide task/task-event history + service operations provenance

- **Schema** (`packages/schema/src/global/runtime/docker-runtime-activity.ts`):
    - `docker_task_history` — every observed swarm task state snapshot with node tag,
      previous/current state, desired state, error, container id, service id/name, slot,
      `event_kind` (`observed` | `state-change`), dedupe `fingerprint` unique, `occurred_at` /
      `observed_at`. Indexes on occurred, node+occurred, service+occurred, task+occurred, state.
    - `docker_service_operations` — operator/system provenance rows (`service_id`,
      `service_name`, `node_id`, `action`, `source`, `actor_id`, `actor_name`, `reason`,
      `detail` jsonb, `occurred_at`) with occurred/service+occurred/action/node indexes.
    - Slot **0248** creates both tables idempotently.
- **Fleet tier** (`apps/api/tier/fleet/src/modules/cluster/**`):
    - `FleetTaskHistoryRecorder` does an initial observation at module init and then observes
      live `SwarmFleet.listTasks()` + `listServices()` every 30 s. Pure mapping
      (`task-history-mapping.ts`) computes a SHA-1 fingerprint over
      `id|state|desiredState|error|containerId|updatedAt`; unchanged fingerprints emit nothing;
      state/desired/error/container changes emit `state-change` with `previousState`; first
      observation or `updatedAt`-only change emits `observed`. Node id is trimmed, blank -> null.
      Writes use `fleet-history.repository.ts` `insert ... onConflictDoNothing` on fingerprint.
      Engine task-list failures are logged and leave the previous map intact; repository failures
      also leave the previous map intact so the transition retries next poll.
    - `FleetHistoryRepository` serves DB-side filtered/paged reads:
      `listTaskHistory` (filters `nodeId`, `serviceId`, `taskId`, `state`, `eventKind`, `q`
      ILIKE over serviceName/taskId/image/error/serviceId, `since`; limit 50 default/200 max)
      and `listServiceOperations` (`serviceId`, `action`, `nodeId`).
    - Provenance writes are best-effort after a successful engine mutation and never fail the
      already-applied mutation: `scale` / `rollback` / `remove` / `force-update` from
      `ClusterService` (`source: fleet.cluster`, actor from optional `CurrentActor`), and
      automatic node-evacuation force-updates (`source: fleet.node-evacuation`, node id = target
      unhealthy node, `actorName: node-evacuation`, reason `unhealthy-node-evacuation`).
    - **Force update is now real**: `ClusterService.forceUpdateService` inspects the service,
      bumps `TaskTemplate.ForceUpdate`, updates it through `DockerEngine.swarmServices`, confirms
      the counter, returns `{serviceId, forceUpdate}`, and records provenance. Missing
      `TaskTemplate` is a typed `SwarmInvalid`. Contract: `cluster.forceUpdateService` POST
      `/cluster/services/force-update`.
    - Fleet contracts (`packages/contracts/fleet/modules/cluster/index.ts`) add
      `cluster.listTaskHistory` GET `/cluster/tasks/history`,
      `cluster.listServiceOperations` GET `/cluster/services/operations`, and
      `cluster.forceUpdateService`; controller methods declare the standard access middleware
      (`read` for reads, `operate` + operator platform role for force-update).
- **BFF** (`apps/api/tier/bff/src/modules/fleet/**`, contract
  `packages/contracts/bff/modules/fleet/fleet.ts`):
    - `GET /fleet/tasks` (`fleetContract.tasks`) — offset-paginated, filterable (`q`, `nodeId`,
      `serviceId`, `taskId`, `state`, `eventKind`, `since`), returned from the fleet tier's
      persisted history. Node names/status resolve best-effort from `cluster.listNodes({includeDown:true})`:
      no node id -> `nodeId/nodeName/nodeStatus` null (older/untagged row); id present but no
      node record -> `nodeName null`, `nodeStatus 'unknown'` (never fabricated); down nodes keep
      `nodeStatus 'down'`.
    - `GET /fleet/service-provenance` (`fleetContract.serviceProvenance`) — paged provenance
      with best-effort node metadata.
    - `POST /fleet/swarm/services/force-update` (`fleetContract.forceUpdateSwarmService`) — BFF
      forwards to `cluster.forceUpdateService`; operator platform role required.
- **Dashboard** (`apps/dashboard/**`):
    - New `/fleet/tasks` page (owned path; route registry hunk below) with task-history filters
      (q/node/service/state/event kind), pagination, JSON export, and a service-provenance table
      with action/service filters and export.
    - Fleet tabs add a `Tasks` link. Service detail History tab reads persisted task history +
      provenance for that service instead of only the engine's current past tasks; the force
      update button and the service row menu action are enabled and open a confirm dialog using
      the new mutation. Force-update success invalidates services, tasks, and provenance.

### 2. Fleet-wide node-tagged engine/network event log

- **Schema** (`packages/schema/src/global/runtime/docker-runtime-activity.ts`):
    - `docker_runtime_activities.node_id text` nullable + index
      `docker_runtime_activities_node_occurred_idx(node_id, occurred_at)` (slot **0249**).
    - `docker_event_log_policies` single-row table (`id='fleet'`, `retention_days` default 7,
      `updated_by`, `updated_at`, `created_at`) in slot **0249**. Written by the BFF, read by
      the runtime retention scheduler.
- **Runtime ingestion** (`common/events/**`, `repositories/runtime/**`):
    - `buildRuntimeActivityRecord` derives `nodeId` in order:
      `event.nodeId` -> `actorAttributes.meshNodeId` -> `actorAttributes['com.docker.swarm.node.id']`
      -> `null` (mesh relay already tags local events with `meshNodeId`; remote node streams
      carry their own tags). Synthetic events with no node stay `null`; no node id is fabricated.
    - `DockerRuntimeActivitiesStore.insert` persists `node_id`; existing fingerprint dedupe and
      retention delete unchanged.
    - Retention scheduler reads the configured policy row each hourly tick (`retentionDays`,
      defaults to 7 on missing/unmigrated rows or invalid values outside 1..365) and prunes
      `docker_runtime_activities` older than that window; a failed read/prune logs and the loop
      survives.
- **BFF read model** (`apps/api/tier/bff/src/modules/fleet/repositories/fleet-ops.repository.ts`):
    - `GET /fleet/swarm/events` now reads persisted `docker_runtime_activities`
      (`category = 'runtime-event'`) directly from Postgres with SQL filters (`sources`, `q`
      ILIKE action/message, `nodeId`), order `occurred_at desc, created_at desc`, and real
      `count(*)` total, instead of the runtime's 5000-row in-memory list. Query schema adds
      `nodeId`; event schema adds `nodeId`, `nodeName`, `nodeStatus` (`active|down|unknown`).
    - Node metadata is resolved best-effort from cluster inventory (`includeDown: true`). Old
      rows with null node id surface as node not recorded; rows with an id not present in the
      inventory surface `nodeStatus: 'unknown'` and null node name (offline/removed node record
      unavailable, never fabricated). If the DB read fails the response is honest degradation:
      `items: []`, `total: null`, `notChecked: ['events']`, never made-up history.
    - `GET /fleet/events/retention` and `POST /fleet/events/retention` (operator platform role)
      read/upsert the single `'fleet'` policy row (`retentionDays` 1..365, `updatedBy` from
      optional `CurrentActor`, `updatedAt` timestamp). Read tolerates a missing table by
      returning the 7-day default; write fails rather than pretending.
- **Dashboard** (`apps/dashboard/src/app/(app)/fleet/events/**`): Events page adds a node
  filter (from fleet overview's swarm node ids, with "not listed" fallback), a Node column
  rendering name/id/"Not recorded", an explicit "Node record unavailable" state for unknown
  ids and `(down)` for down nodes, removes the old "this node only, fleet-wide not served"
  copy, and adds a retention policy panel (days + save + updated metadata). No polling added.

### 3. Image-scan lifecycle ops

- **Schema** (`packages/schema/src/global/runtime/docker-security-scan.ts`):
    - `docker_image_scan_policies` single-row table (`id='fleet'`, `rescan_enabled` default true,
      `rescan_max_age_hours` default 168, `history_retention_days` default 30,
      `history_max_entries_per_image` default 50, `updated_by`, `updated_at`, `created_at`).
    - New index `docker_image_security_scan_history_identifier_created_idx(image_identifier_normalized, created_at)`
      for retention/overflow pruning. Slots **0250** creates table + index idempotently.
- **Runtime** (`apps/api/tier/runtime/src/modules/docker/**`):
    - `DockerImageScansStore.readPolicy()` reads the `'fleet'` row with defaults
      `{rescanEnabled: true, rescanMaxAgeHours: 168, historyRetentionDays: 30,
historyMaxEntriesPerImage: 50}` and sanitises bounds; missing table returns defaults.
    - `pruneHistory()` deletes history rows older than `now - retentionDays` then deletes rows
      beyond the newest `maxEntriesPerImage` per `image_identifier_normalized` (created_at desc,
      id desc); tolerant of a missing table (returns 0); never deletes current scans or lifecycle
      rows. Pure planner in `scan-storage/scan-history-prune.ts`.
    - `DockerImageScanPolicyScheduler` (`domains/images/queue/docker-image-scan-policy.scheduler.ts`,
      token `DOCKER_IMAGE_SCAN_POLICY_SCHEDULER`, 15-minute tick, 60 s startup delay) reads the
      policy, always prunes history, and when rescan is enabled runs the age-based pass on the
      existing auto-scan queue (`runRescanPolicyPass`) with source `rescan_policy`: tracked
      images whose current generation was never scanned or whose `lastUpdated` is older than
      `rescanMaxAgeHours` are enqueued through the existing dedupe/pressure/concurrency gates.
      Per-image failures are isolated and the tick catches/logs failures.
    - Failure honesty:
        - `deriveScanStatus` now returns `completed` **only** when at least one of trivy/grype
          completed; all failed/unavailable/skipped or none -> `error`. All-skipped/no-target
          scans persist `error` and emit an error stream event, never a completed/clean scan.
        - Scanner results classify Docker engine unavailability (`DockerUnavailable`,
          `DockerNotFound`, `DockerInvalid`) and missing scanner images as `status: 'unavailable'`
          with an error naming the dependency; generic non-zero exit/output errors stay `failed`.
    - Dashboard scan panel surfaces scanner `unavailable` results with an explicit
      "Scanner unavailable — not a clean result" alert naming the scanner error; the existing
      clean-claim guard stays intact.
- **BFF** (`apps/api/tier/bff/src/modules/fleet/**`):
    - `GET /fleet/images/scan-policy` / `POST /fleet/images/scan-policy` (`imageScanPolicy`,
      `updateImageScanPolicy`; mutation operator platform role) read/upsert the `'fleet'` policy
      row (defaults as above; `updatedBy` from optional `CurrentActor`).
    - `GET /fleet/images/scan-rollup` (`imageScanRollup`) builds the fleet vulnerability
      aggregate/status rollup from persisted alive lifecycle rows + current scans + policy:
      `totals { images, scanned, stale, unscanned, unavailable }`, `findings { critical, high,
medium, low, unknown, total }`, `affectedImages { critical, high, medium, low, total }`,
      `lastScanAt`, and the effective `policy`. Status derivation:
        - no scan for the alive generation -> `unscanned`
        - `scanStatus !== 'completed'` -> `unavailable`
        - completed with no completed trivy/grype scanner result -> `unavailable` (never clean)
        - completed with a vulnerability scanner completed: older than policy max age -> `stale`,
          else `scanned`
          Findings count only completed scans with a completed vulnerability scanner (`scanned` /
          `stale`); unavailable scans contribute no findings and are never counted as zero-finding
          clean. Pure builder `fleet-scan-rollup.ts` + spec.
    - **Typed unavailable** contract error `IMAGE_SCAN_UNAVAILABLE` (code, status 503,
      payload `{ dependency: 'scan-tables'|'runtime'|'docker'|'scanner-image', reason }`, builder
      `imageScanUnavailableError`). Missing scan/lifecycle tables (PG 42P01 or nested
      relation-missing causes) map to this error on rollup and policy update; the screen never
      renders an empty/zero rollup as clean. Policy read tolerates a missing policy table by
      returning defaults, matching the runtime.
- **Dashboard** (`apps/dashboard/src/app/(app)/fleet/images/**`,
  `apps/dashboard/src/domains/swarm/components/image-scan-panel.tsx`):
    - Images page adds a "Fleet scan posture" panel showing tracked/scanned/stale/unscanned/
      unavailable totals, severity findings, affected images and last scan; warns explicitly
      that unscanned/unavailable images are not clean; typed unavailable errors show dependency
        - reason and never zeros. Adds an editable scan-policy form (rescan toggle, max age hours,
          retention days, max entries per image) with validation, save mutation and current
          updated metadata.
    - Scan panel adds the unavailable-scanner alert; existing history/clean guards retained.

## Tables, slots and ownership snippets (primary only)

Slots **0248–0250** are claimed by F04. Exact schema declarations live in the two owned schema
files; no schema barrel or package.json export edit is needed because both files were already
exported by subpath and by the runtime barrel.

### `packages/schema/src/ownership/table-ownership.ts`

Add to `TABLE_OWNERSHIP` in the runtime/docker section:

```ts
    // F04: fleet task state history and service operation provenance. The fleet
    // tier is the single writer; the BFF reads through the fleet contract.
    docker_task_history: 'fleet',
    docker_service_operations: 'fleet',
    // F04: single-row policies. The BFF owns the operator write path; runtime reads.
    docker_event_log_policies: 'bff',
    docker_image_scan_policies: 'bff',
```

Add to `SHARED_TABLES` (before the closing `]`):

```ts
    {
        table: 'docker_runtime_activities',
        writer: 'runtime',
        readers: ['bff'],
        reason: 'F04: runtime persists every node-tagged engine/network activity; the BFF fleet events read model queries this table directly for SQL filtering, node tagging and true paged totals.',
    },
    {
        table: 'docker_event_log_policies',
        writer: 'bff',
        readers: ['runtime'],
        reason: 'F04: the BFF writes the single fleet event-log retention policy row; the runtime retention scheduler reads it each tick and falls back to the 7-day default when absent.',
    },
    {
        table: 'docker_image_scan_policies',
        writer: 'bff',
        readers: ['runtime'],
        reason: 'F04: the BFF writes the single fleet image-scan lifecycle policy row; the runtime scan-policy scheduler reads it to prune history and schedule age-based rescans.',
    },
    {
        table: 'docker_image_security_scans',
        writer: 'runtime',
        readers: ['bff'],
        reason: 'F04: runtime writes current image scans; the BFF fleet scan rollup reads them read-only to aggregate fleet vulnerability counts and never writes them.',
    },
    {
        table: 'docker_image_security_lifecycle',
        writer: 'runtime',
        readers: ['bff'],
        reason: 'F04: runtime maintains image lifecycle generations; the BFF fleet scan rollup reads alive lifecycle rows read-only to know which images are tracked and which generation is current.',
    },
```

`docker_task_history` and `docker_service_operations` need no `SHARED_TABLES` entry: fleet
writes them and the BFF reaches them only through the fleet contract. Existing entries
`docker_image_security_scans`, `docker_image_security_scan_history`,
`docker_image_security_lifecycle`, `docker_runtime_activities` remain `'runtime'` in
`TABLE_OWNERSHIP`.

## Shared-file snippets (primary only; NOT edited by F04)

### 1. Dashboard route registry — `apps/dashboard/src/routes/index.ts`

The new `/fleet/tasks` page has `route.info.ts` under
`apps/dashboard/src/app/(app)/fleet/tasks/`. Either regenerate:

```sh
cd apps/dashboard && bun --bun scripts/run-declarative-routing.ts build
```

or apply these two hunks (imports sorted with the Fleet routes; helper after `FleetServicesServiceName`):

```ts
import * as FleetTasksRoute from '@/app/(app)/fleet/tasks/route.info'
```

```ts
export const FleetTasks = makeRoute(
    '/fleet/tasks',
    {
        ...defaultInfo,
        ...FleetTasksRoute.Route,
    },
    { page: FleetTasksRoute.page, layout: FleetTasksRoute.layout }
)
```

`apps/dashboard/src/app/(app)/fleet/_components/fleet-tabs.tsx` currently links Tasks with the
literal `'/fleet/tasks'` so the tab works before regeneration; after regeneration switch that
entry to `FleetTasks()` if desired (`FleetTabs` is owned by F04 and already edited).

### 2. OpenAPI snapshot artifact — `apps/api/tier/bff/src/orpc/openapi/snapshot-v1.json`

Not F04-owned and deliberately not edited. The checked-in snapshot is stale against the new
BFF fleet procedures (and other bundles' concurrent contract changes), so
`apps/api/tier/bff/src/orpc/openapi/openapi.spec.ts` currently fails its snapshot assertions.
Regenerate after all bundles' contracts are merged:

```sh
cd /Users/mathis/.local/share/opencode/worktree/fwave && bun scripts/generate-openapi.ts
```

### 3. Already applied (owned path)

`apps/api/tier/fleet/src/authz-declarations.spec.ts` updated the converted cluster procedure
count `['cluster', 33]` -> `['cluster', 36]` for the three new cluster procedures. No other
authz/access ledger change was made; `check-access-requirements` passes with the existing 47
legacy exceptions unchanged.

## Degraded paths accepted

- **Old/offline/removed nodes:** persisted events with null `node_id` return null node fields
  and render as "Not recorded (older event)". A node id absent from cluster inventory returns
  `nodeName: null`, `nodeStatus: 'unknown'` and renders "Node record unavailable"; a down node
  renders with `(down)`. No events or node names are fabricated. If the events DB read fails,
  BFF returns `items: []`, `total: null`, `notChecked: ['events']`.
- **Task history gaps:** Docker/engine task events are not relied on; the fleet recorder polls
  live tasks every 30 s plus initial load, so transitions are captured on the next observation.
  Service name is null when the service snapshot failed; image is null (not present in the live
  task runtime view). `previousState` is null on the first observation after a process start
  (dedupe fingerprint still prevents duplicate rows across restarts). Node names in task
  history/provenance are best-effort from cluster inventory; unknown nodes stay unknown.
- **Provenance best effort:** recording a provenance row never reverses or fails an engine
  mutation that already succeeded; a DB write failure logs a warning. `actorId` is captured
  from optional `CurrentActor` and may be null for system/scheduled actions.
- **Env kill switch:** `DISABLE_AUTO_SCAN=true` still disables the rescan pass entirely
  (existing auto-scan behaviour); policy/history prune still works only if the pass runs, so a
  disabled auto-scan environment does not enqueue scheduled rescans.
- **Scanner unavailable:** Docker/scanner-image unavailability is recorded as scanner
  `unavailable`/persisted `error`, never `completed`; dashboard shows unavailable and refused
  rather than clean. No-target scans now emit error rather than completed. The manual path is
  running trivy/grype outside the platform as before.
- **Scan rollup availability:** missing scan lifecycle/current/policy tables return the typed
  `IMAGE_SCAN_UNAVAILABLE` 503 payload naming `scan-tables`; never a zero/clean rollup.
- **BFF scan policy read:** missing policy table returns defaults (same as runtime);
  policy update fails typed `IMAGE_SCAN_UNAVAILABLE` instead of pretending to save.
- **Existing BFF image-scan stream** still returns its existing `notChecked`/`denied` event
  degradation for stream failures (unchanged from before F04).

## Commands actually run (manager, final tree unless noted)

All from `/Users/mathis/.local/share/opencode/worktree/fwave` unless `cd` shown.

| Command                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Result                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cd packages/schema && bun check --no-script src/global/runtime/docker-runtime-activity.ts src/global/runtime/docker-security-scan.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `✓ No type errors in 2 files [224.70ms]`                                                                                                                                                                                                                                                                                                              |
| `cd packages/contracts/fleet && bun check --no-script modules/cluster/index.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `✓ No type errors in 3 files [320.96ms]`                                                                                                                                                                                                                                                                                                              |
| `cd packages/contracts/bff && bun check --no-script modules/fleet/fleet.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `✓ No type errors in 52 files [1030.63ms]`                                                                                                                                                                                                                                                                                                            |
| `cd packages/schema && bun x vitest run src/global-migrations.spec.ts src/ownership/table-ownership.spec.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `global-migrations`: 1 file/4 tests passed. `table-ownership` suite failed to load: `Failed to resolve entry for package "@deployer/contracts-common"` (missing built workspace dist in this worktree; not F04). Primary must rerun after shared registry snippet + packages built.                                                                   |
| `cd apps/api/tier/runtime && bun x vitest run src/modules/docker/repositories/runtime/runtime-activity-mapping.spec.ts src/modules/docker/repositories/runtime/docker-runtime-activities.spec.ts src/modules/docker/common/events/docker-runtime-activity-retention.scheduler.spec.ts src/modules/docker/repositories/images/security/docker-image-scans.store.spec.ts src/modules/docker/repositories/images/security/scan-storage/scan-history-prune.spec.ts src/modules/docker/repositories/images/security/docker-image-scanner/docker-image-scanner.types.spec.ts src/modules/docker/repositories/images/security/docker-image-scanner/docker-image-scanner.service.spec.ts src/modules/docker/domains/images/queue/docker-image-auto-scan-listener.service.spec.ts src/modules/docker/domains/images/queue/docker-image-scan-policy.scheduler.spec.ts` | `Test Files 9 passed (9), Tests 67 passed (67)`                                                                                                                                                                                                                                                                                                       |
| `cd apps/api/tier/runtime && bun x vitest run src/modules/deployment/services/deployment-security-scan src/modules/registry/services/project-registry-images.service.spec.ts src/modules/docker/controllers/docker.controller.spec.ts src/modules/docker/controllers/docker.controller.authz.spec.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `Test Files 4 passed (4), Tests 42 passed (42)`                                                                                                                                                                                                                                                                                                       |
| `cd apps/api/tier/fleet && bun x vitest run src/modules/cluster src/contract-surface.spec.ts src/authz-declarations.spec.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `Test Files 13 passed (13), Tests 127 passed (127)`                                                                                                                                                                                                                                                                                                   |
| `cd apps/api/tier/bff && bun x vitest run src/modules/fleet/fleet-scan-rollup.spec.ts src/modules/fleet/fleet-ops.repository.spec.ts src/modules/fleet/fleet.mappers.spec.ts src/modules/fleet/services/fleet.service.spec.ts src/orpc/http-surface.spec.ts src/orpc/openapi/openapi.spec.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `Test Files 1 failed                                                                                                                                                                                                                                                                                                                                  | 5 passed (6), Tests 2 failed | 84 passed (86)`— only`openapi.spec.ts`snapshot assertions (stale shared`snapshot-v1.json`, also covers other bundles' contract changes; see snippet 2) |
| `cd apps/dashboard && bun x vitest run src/domains/fleet/models/task-history-model.spec.ts src/domains/fleet/models/image-scan-ops-model.spec.ts src/domains/swarm/model.spec.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `Test Files 3 passed (3), Tests 47 passed (47)`                                                                                                                                                                                                                                                                                                       |
| `bun --bun scripts/check-contract-implementations.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `OK: 1777 procedures across 7 contract packages are implemented...`                                                                                                                                                                                                                                                                                   |
| `bun --bun scripts/check-contract-errors.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `OK: all 1783 contract procedures declare .errors()`                                                                                                                                                                                                                                                                                                  |
| `bun --bun scripts/check-package-subpath-imports.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `ok — every subpath is exported by its package`                                                                                                                                                                                                                                                                                                       |
| `bun --bun scripts/check-access-requirements.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `OK: every served procedure declares exactly one access middleware (47 legacy ... excepted)`                                                                                                                                                                                                                                                          |
| `bun --bun scripts/check-dashboard-polling.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `PASS: no new dashboard polling — 3 legacy refetchInterval site(s)...`                                                                                                                                                                                                                                                                                |
| `bun --bun scripts/check-design-tokens.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `PASS: no new design-token findings — 20 recorded site(s).`                                                                                                                                                                                                                                                                                           |
| `bun --bun scripts/check-a11y-audit.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `PASS: no new accessibility-audit findings — 6 recorded site(s).`                                                                                                                                                                                                                                                                                     |
| `cd apps/dashboard && bun check --no-script --no-follow-imports --all <21 changed non-spec dashboard files>`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `✓ No type errors in 20 files [10.91s]`                                                                                                                                                                                                                                                                                                               |
| `cd apps/api/tier/runtime && bun check --no-script --no-follow-imports --all <changed runtime files>`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `Found 12 errors in 3 files` (also 13 with spec count earlier): all unresolved workspace package dist (`Cannot find module '@deployer/docker'`, EnvService Pick collapse) plus pre-existing scanner lines; no F04-specific logic errors. Full path-following check in this worktree also reports pre-existing missing-dist errors across 52–68 files. |
| `cd apps/api/tier/fleet && bun check --no-script --no-follow-imports --all <changed fleet non-spec files>`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `Found 27 errors in 5 files`: all cascading from unresolved `@deployer/docker`/`@deployer/node-state`/`@deployer/swarm` dist (recorder `tasksExit.value` unknown follows from unresolved `SwarmFleetShape`); worker's isolated mapping/repository/service-op check passed (`✓ No type errors in 3 files`).                                            |
| `cd apps/api/tier/bff && bun check --no-script --no-follow-imports --all <changed bff non-spec files>`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `Found 25 errors in 1 file`: all pre-existing lines 457–1622 in `fleet.service.ts` (missing `@deployer/service-client` etc. dist); new F04 code has no errors. Other 9 BFF files passed (`✓ No type errors in 9 files`).                                                                                                                              |
| Worker A prior checks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `packages/schema` check passed; runtime 9 specs / 51 tests passed; `docker-runtime-activity-retention.scheduler.spec.ts` etc. added.                                                                                                                                                                                                                  |
| Worker B prior checks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | schema check passed; runtime 6 owned specs / 45 tests passed.                                                                                                                                                                                                                                                                                         |
| Worker C prior checks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | fleet contract check passed; `check-contract-errors` OK; fleet cluster + contract-surface 10 files / 109 tests passed (before manager added authz-declarations spec; final manager run 13 files / 127 tests).                                                                                                                                         |
| Worker D prior checks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | contracts check passed; BFF 5 files/71 tests passed before manager included openapi spec; dashboard model 3 files/47 tests passed; checks access/polling/contract-errors passed.                                                                                                                                                                      |

Formatting: all touched TypeScript files formatted with `bun x prettier --write` (manager
spot-check `bun x prettier --check` on new files passed). `.sql` files have no configured
prettier parser and were left intact.

## Blockers / primary actions

1. Add the `table-ownership.ts` snippet above (`TABLE_OWNERSHIP` + `SHARED_TABLES`) and rerun
   `cd packages/schema && bun x vitest run src/ownership/table-ownership.spec.ts` in a built
   tree.
2. Register the dashboard `/fleet/tasks` route (regenerate routes or apply snippet 1).
3. Regenerate the BFF OpenAPI snapshot artifact with `bun scripts/generate-openapi.ts` after
   all bundles merge (the current local failure includes F03 network contract changes too).
4. Full workspace type-check could not pass locally because workspace packages are not built
   in this worktree (missing `@deployer/*` dist) and F00 forbids build-type tasks here; rerun
   `bun check --no-script` on the owned paths in the primary's built tree.
5. No code blockers found in F04-owned paths.

## Commit plan

None. No commits or pushes were made by any worker or manager; primary integrates and commits.
Suggested grouping if useful: (a) schema+migrations 0248–0250 + ownership snippet; (b) runtime
event log/scan lifecycle; (c) fleet tier history/provenance/force-update + contracts; (d) BFF
fleet contracts/repository/service/controller; (e) dashboard fleet tasks/events/images/service
actions + shared routes/OpenAPI snapshot regeneration.
