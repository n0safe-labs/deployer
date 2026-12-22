# H02 — Runtime execution, provisioning & lifecycle: integration handoff

Bundle **H02** of the H-wave (`docs/feature-wave/H00-roadmap.md`): runtime jobs worker loop + lease
recovery/expiry; due-schedule tick + K8s/Nomad batch executors; real process engine adapter + hardening
gates + process policy read/write; K8s/Nomad runtime deployment door provisioning + NetworkPolicy/PDB/egress;
orphan/TTL GC + port-lease GC + app health auto-probe/report.

Worktree `/Users/mathis/.local/share/opencode/worktree/hwave`, branch `hwave`, base `363c03050`.
No manager or worker committed or pushed. H01/G01–G05/H06–H10 work in the tree is preserved.
Shared files listed below (schema barrels/ownership, env schema, deployment module wiring) are primary-owned
snippets; `runtime-app.module.ts` and node-agent runtime transport were wired in place because they are
H02-owned. `scripts/g05/protocol-coverage.json`, `protocol/**`, `packages/contracts/runtime-protocol/**`,
`packages/runtime-sdk/**`, `docs/protocol/runtime-v1.md` were regenerated/updated in tree.

## Slots, tables and migrations

H02 owns slots **0323–0327** (`20261216012400`–`20261216012800`).

| Slot | Migration                                                                                             | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---- | ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0323 | unused / reserved                                                                                     | Jobs worker uses existing `runtime_jobs`/`runtime_job_attempts`/`runtime_app_tasks` (0285) and `runtime_app_process_policies` (0283); no schema change needed.                                                                                                                                                                                                                                                                                                                                                                                      |
| 0324 | `packages/schema/migrations/global/20261216012500_0324_runtime_app_schedule_dispatch/migration.sql`   | ALTER `runtime_app_schedules`: `dispatch_lease_owner`, `dispatch_lease_expires_at`, `external_cluster_id`, `external_namespace`, `external_datacenter`, `external_job_name`, lease-pair/length checks, partial claim index. ALTER `runtime_app_schedule_runs`: external provider/cluster/namespace/name/uid/status/spec_hash/refusal_code/dependency/manual_path, checks, partial unique slot `(schedule_id, scheduled_for)` and external-name indexes. Drizzle `runtime-app-schedules.ts`; spec `runtime-app-schedule-dispatch-migration.spec.ts`. |
| 0325 | `packages/schema/migrations/global/20261216012600_0325_runtime_app_process_hardening/migration.sql`   | New `runtime_app_process_hardening_policies` (per-workload runAsUid/Gid, privileged=false, capabilitiesDrop/Add, readonlyRootfs=true, noNewPrivileges=true, seccompProfile=`RuntimeDefault`, revision, checks, unique workload). Drizzle `runtime-app-process-hardening.ts`; spec `runtime-app-process-hardening-migration.spec.ts`.                                                                                                                                                                                                                |
| 0326 | `packages/schema/migrations/global/20261216012700_0326_deployment_runtime_provisioning/migration.sql` | New `deployment_runtime_resources` (provider/kind/status/refusal/UID/generation/version/specHash/revision mapping), `deployment_runtime_operations` (idempotency key+request hash operation ledger), `runtime_door_provisionings` (cluster-scoped runtime door DaemonSet/ConfigMap/host-volume mapping). Drizzle `deployment-runtime-provisioning.ts`; spec `deployment-runtime-provisioning-migration.spec.ts`.                                                                                                                                    |
| 0327 | `packages/schema/migrations/global/20261216012800_0327_runtime_app_gc_health_probes/migration.sql`    | New `runtime_app_gc_runs` (run ledger/counters/refusals), `runtime_app_gc_state` (singleton lease/cursor state), `runtime_app_health_probe_runs` (history/transition/report+notification status), `runtime_app_health_probe_state` (per-deployment thresholds/state/lease). Drizzle `runtime-app-gc.ts`, `runtime-app-health-probe.ts`; spec `runtime-app-gc-health-probe-migration.spec.ts`.                                                                                                                                                       |

All SQL is idempotent (`CREATE TABLE/INDEX IF NOT EXISTS`, guarded `ADD COLUMN IF NOT EXISTS`,
drop-if-exists+add constraints, `INSERT ... ON CONFLICT DO NOTHING` for state seed, `--> statement-breakpoint`).
No secret columns. `runtime-app-g04-migrations.spec.ts` was updated to merge the additive 0324
columns/checks/indexes into its 0286 Drizzle parity check; base 0286 assertions stay exact.

### Ownership / barrels (primary applies — NOT edited by H02)

`packages/schema/src/global/runtime/index.ts` append:

```ts
export * from './deployment-runtime-provisioning'
export * from './runtime-app-gc'
export * from './runtime-app-health-probe'
export * from './runtime-app-process-hardening'
```

`packages/schema/src/service/runtime/index.ts` append:

```ts
export { runtimeAppProcessHardeningPolicies } from '../../global/runtime/runtime-app-process-hardening'
export {
    deploymentRuntimeOperations,
    deploymentRuntimeResources,
    runtimeDoorProvisionings,
} from '../../global/runtime/deployment-runtime-provisioning'
export {
    runtimeAppGcRuns,
    runtimeAppGcState,
} from '../../global/runtime/runtime-app-gc'
export {
    runtimeAppHealthProbeRuns,
    runtimeAppHealthProbeState,
} from '../../global/runtime/runtime-app-health-probe'
```

`packages/schema/src/ownership/table-ownership.ts` inside `TABLE_OWNERSHIP` add:

```ts
    // H02: runtime-app process hardening policy.
    runtime_app_process_hardening_policies: 'runtime',
    // H02: K8s/Nomad deployment door resource mapping + operation ledger + runtime door.
    deployment_runtime_resources: 'runtime',
    deployment_runtime_operations: 'runtime',
    runtime_door_provisionings: 'runtime',
    // H02: runtime-app GC run ledger/state and app health probe history/state.
    runtime_app_gc_runs: 'runtime',
    runtime_app_gc_state: 'runtime',
    runtime_app_health_probe_runs: 'runtime',
    runtime_app_health_probe_state: 'runtime',
```

Apply global barrel + service barrel + ownership together; then `table-ownership.spec.ts` and
`service-barrels.spec.ts` cover the new tables.

## Shared wiring snippets (primary applies — NOT edited)

### 1. Runtime door provisioning module wiring + env schema

`apps/api/tier/runtime/src/modules/deployment/deployment.module.ts` imports and providers
(`RuntimeDb`, `RunnersDomainModule` → `KubernetesClusterRegistry`/`RunnerEnvPort`, `EnvModule` already present):

```ts
import {
    KubernetesRuntimeDoorAdapter,
} from './services/runtime-door-provisioning/kubernetes-runtime-door.adapter'
import {
    NomadRuntimeDoorAdapter,
} from './services/runtime-door-provisioning/nomad-runtime-door.adapter'
import {
    RuntimeDoorProvisioningRepository,
} from './services/runtime-door-provisioning/runtime-door-provisioning.repository'
import {
    RuntimeDoorProvisioningService,
} from './services/runtime-door-provisioning/runtime-door-provisioning.service'

// providers:
{ provide: RuntimeDoorProvisioningRepository, useClass: RuntimeDoorProvisioningRepository.live },
{ provide: KubernetesRuntimeDoorAdapter, useClass: KubernetesRuntimeDoorAdapter.live },
{ provide: NomadRuntimeDoorAdapter, useClass: NomadRuntimeDoorAdapter.live },
{ provide: RuntimeDoorProvisioningService, useClass: RuntimeDoorProvisioningService.live },
```

Service requirements: `RuntimeDoorProvisioningRepository | RuntimeDoorRepositoryRequirements |
KubernetesRuntimeDoorAdapter | NomadRuntimeDoorAdapter | KubernetesClusterRegistry | RunnerEnvPort`.
The service methods (`applyDeployment`, `reconcileDeployment`, `deleteDeployment`, `provisionRuntimeDoor`,
`reconcileRuntimeDoor`, `getDeploymentResources`) are real and tested with in-memory repository/fake clients,
but no deployment execution primitive or HTTP/oRPC surface calls them yet — primary must wire
`applyDeployment`/`reconcileDeployment`/`deleteDeployment` into the K8s/Nomad deployment path (or expose an
operator procedure) so the provisioning layer is reachable in production.

`packages/config/env/src/index.ts` `apiEnvSchema` near the Kubernetes keys:

```ts
    KUBERNETES_RUNTIME_DOOR_HOST_PATH: zod.string().trim().min(1).optional(),
```

The runtime-door adapter reads the injected `RunnerEnvPort` first and falls back to raw
`process.env.KUBERNETES_RUNTIME_DOOR_HOST_PATH` until the schema key lands. Add `DEPLOYER_APP_ORIGIN_HEALTH`
(or `HEALTH_SERVICE_URL`) for health report POSTs, and `MESH_NODE_ID` (fallback `HOSTNAME`/`local`) for GC
local-node port-lease ownership.

### 2. Runtime-app module wiring (applied in tree)

`apps/api/tier/runtime/src/modules/runtime-app/runtime-app.module.ts` now imports `EnvModule` and
`serviceLifecycle`, and provides:

- `RuntimeAppProcessPolicyRepository` (over `GlobalDatabaseService`);
- `RunnerEnvPort` (`useExisting: EnvService`), `KubernetesClusterRepository.live`,
  `KubernetesClusterRegistry.live`;
- `RuntimeAppScheduleExecutorPort.live`, `RuntimeAppScheduleScheduler.live` + `serviceLifecycle`;
- `RuntimeAppJobsWorker.live`, `JobNodeAdminTransportPort` + `serviceLifecycle`;
- `RuntimeAppGcRepository.live`, `RuntimeAppGcService.live` (factory passes
  `localNodeId: process.env.MESH_NODE_ID ?? process.env.HOSTNAME ?? 'local'`), `RuntimeAppGcWorker.live` +
  `serviceLifecycle`;
- `RuntimeAppHealthProbeRepository.live`, `RuntimeAppHealthProbeService.live`,
  `AppHealthProbePort` (`NodeAdminHealthProbePort.live`), `AppHealthReportPort`
  (`liveHttpAppHealthReportPort(PlatformSecret)` — `NodeStateModule` is global), `RuntimeAppHealthProbeWorker.live`
    - `serviceLifecycle`.

No root `app.module.ts` edit needed (`RuntimeAppRouteModule` already imported). Node-agent
`runtime-transport.module.ts`/controller already serve the four new process procedures.

### 3. BFF / dashboard / CLI

No BFF contracts/controllers or dashboard shell/nav/routes/literal allowlist were changed. No new BFF
procedures; runtime-app procedures remain workload-facing. Optional product follow-ups: dashboard screens for
jobs worker attempts/tasks, schedule external runs, process policy/hardening records, GC runs, health probe
history (pure models/services can consume existing runtime endpoints or new operator read endpoints later).

## Feature summaries

### 1. Runtime jobs worker loop + lease recovery/expiry

- `runtime-app.jobs.worker.ts`: `RuntimeAppJobsWorker` Effect `ServiceLifecycle` (sleep-first bounded loop,
  never crashes host), env config (`RUNTIME_APP_JOBS_WORKER_{ENABLED,INTERVAL_MS,CONCURRENCY,BATCH_SIZE,LEASE_MS,HEARTBEAT_MS}`,
  `RUNTIME_APP_JOBS_BACKOFF_{BASE,MAX}_MS`; bounded positive ints), injected clock/workerId, tick returns
  recovered/expired/claimed/completed/failed/retried/deadLettered/abandoned outcomes.
- Tick recovers expired leases (bounded ordered, `FOR UPDATE SKIP LOCKED`), expires TTL jobs, claims due jobs
  up to batch/concurrency, runs each under heartbeat race (`JobRunner` `LeaseLost` idiom): execution raced
  against heartbeat loop; lease lost/missed heartbeats abandon without writing terminal state; completion/fail
  only while lease held and unexpired.
- Repository/service hardening (`runtime-app.g04.repository.ts` job methods, `runtime-app.jobs.service.ts`):
  complete/fail require `status='leased'`, owner, `leaseExpiresAt > now`, attempt number match; fail supports
  `permanent`, exponential backoff `runAt` (bounded base/max), dead-letter at `attempts >= maxAttempts`;
  recover requeues with backoff or terminal `lease_expired`/`ttl_expired` when TTL elapsed; TTL expire bounded;
  conditional `updateJobIfStatus`/`cancelJobIfActive`/`expireJobIfDue` close cancel/expire/terminal races
  (cancel replay/409 conflicts preserved); `expireIfDue` no longer swallows store errors or overwrites
  completed rows; `expireIfDue` audits/events TTL terminal.
- Executors (`runtime-app.jobs.executors.ts`, `runtime-app.jobs.rules.ts`): schedule payload (strict zod parse
  of `scheduleId/runId/trigger/command/image/imageDigest/scheduledFor`) and explicit `payload.kind: 'task'`
  run through `ProcessEnginePort.runTask` using `buildHardenedProcessSpec`, persisted `runtime_app_tasks` rows
  (status running/succeeded/failed/timed_out, image/digest/commandDigest/exitCode/output redacted+truncated/
  outputTruncated/timedOut/containerId/error/times) and job result `{ taskId, exitCode, outputTruncated,
timedOut }`; schedule jobs update linked schedule run through tenant/job-scoped
  `updateScheduleRunForJob` (cross-tenant/foreign-job payload IDs cannot mutate runs). Persisted process
  hardening policy is applied to job task specs (run-as/limits/kill switch).
- Typed refusals: `unsupported_job_kind`/`invalid_job_payload` (`dependency: job-executor`, manual path,
  permanent dead-letter), `job_executor_unavailable`/`node_agent_executor_unavailable`
  (`dependency: node-admin-transport`, manual path, permanent), `process_engine_unavailable`/`process_engine_*`
  (`dependency: process-engine`, manual path, retryable), `image_unavailable` (`dependency: deployment-image`),
  `job_failed`/`job_timed_out` (retryable), `kill_switch_enabled` (`dependency: process-kill-switch`);
  terminal failures persist `{ refusal: { code, dependency, manualPath, message } }` in `job.result` and a
  sanitized error string; worker claim/complete/fail/dead-letter/recover/expire audit rows use tenant from
  persisted job row (never payload).
- Scope/feature gates and idempotency remain at node-agent runtime door (`jobs.read/write`, features,
  `RuntimeIdempotencyService`); worker consumes persisted rows only; no new public procedures.

### 2. Due-schedule tick + K8s/Nomad batch schedule/job executors

- `runtime-app.schedule-scheduler.ts`: `RuntimeAppScheduleScheduler` `ServiceLifecycle` (sleep-first bounded
  loop, injected clock/workerId/`isLeader`/`isNodeConfigured`, unique default worker id
  `runtime-app-scheduler-<hostname>-<uuid>`), env `RUNTIME_APP_SCHEDULE_TICK_{ENABLED,INTERVAL_MS,BATCH_LIMIT,LEASE_MS,CATCH_UP,EXECUTOR_TIMEOUT_MS}`;
  `leader=false`/`nodeConfigured=false` gate before reads/writes/audit (no mutation).
- `runtime-app.schedules.service.ts` + repository: transactional `claimDueSchedules` (`FOR UPDATE SKIP
LOCKED`, lease owner/expiry, rowVersion bump returned), lease release in `finally`; due slot from stored
  `nextRunAt` (fallback computed), missed-window skip (`missed_window`) when catch-up disabled, honest
  catch-up policy when enabled, next run computed via `@deployer/capabilities` `nextRunAt`; overlap
  `skip|allow|replace` with active-run reconciliation (Docker job terminal status + external terminal sync),
  replace marks old skipped and cancels queued/leased old job; slot/run idempotency (unique
  `(schedule_id, scheduled_for)` + deterministic job idempotency key `schedule:<scheduleId>:<ISO>`); advance
  bumps rowVersion and surfaces `schedule_advance_conflict` instead of swallowing failures; pause/resume/delete
  semantics preserved; audit/events for run/skip/missed/failed/sync with row tenant claims.
- External reconciliation: `RuntimeAppScheduleExecutorPort.reconcileRun` polls K8s batch/v1 Job / Nomad job +
  allocations; terminal mapping succeeded/failed; dependency refusals leave enqueued with `externalStatus:
unknown` + refusal fields and audit denied (no fake terminal/active).
- `runtime-app.schedule-executors.ts` + `runtime-app.schedule-executor.rules.ts`: real one-shot K8s
  batch/v1 Job and Nomad batch job dispatch reusing H09 `KubernetesScheduleApi`/`NomadScheduleApi`,
  namespace binding, manual paths and error classes; deterministic DNS-1123/Nomad names, ownership labels,
  digest image, argv→command/args, K8s securityContext hardened (non-root, no privilege escalation, read-only
  rootfs, drop ALL, RuntimeDefault seccomp), Nomad Docker driver hardening via shared hardening fields,
  backoff/activeDeadline/ttl; K8s 409→GET and Nomad existing job ownership-checked idempotent replay; external
  fields/status/spec hash persisted on runs; docker placement still enqueues `runtime_jobs` consumed by F1
  worker. `runNow` supports external placements; missing executor port keeps legacy `placement_unsupported`
  (unit harness), live port refuses typed when config/dependency missing.
- Typed refusals: `schedule_executor_dependency_missing` 412 with
  `{code:'dependency_missing', dependency:'kubernetes-cluster-credentials'|'kubernetes-cluster'|'kubernetes-namespace'|'NOMAD_ADDR'|'NOMAD_TOKEN'|'nomad-config', manualPath: KUBERNETES_MANUAL_PATH|NOMAD_MANUAL_PATH,
provider}`; `namespace_not_allowed` (`kubernetes-namespace`/`nomad-namespace`, manual path); `ownership_conflict`;
  `schedule_executor_upstream_failed` 503 retryable (`kubernetes-api`/`nomad-api`, provider/operation/status,
  manual path); `schedule_executor_timeout` 503 retryable; failed runs persist error/refusalCode/dependency/
  manualPath; no fake running/job row for refused external placement. No public procedure changes.

### 3. Real process engine adapter + hardening gates + policy read/write

- Engine (`runtime-app.g04.engine.ts`): local `DockerEngine` ProcessEnginePort live now returns live
  inspect hardening fields + seccomp profile evidence + health (unknown when probe/health absent), supports
  `signalProcess` (SIGTERM/SIGKILL via stop/kill; unsupported signals typed `signal_unsupported`), strips
  runtime-only seccomp marker before Docker create, verifies hardening after create; live health honest:
  missing container → `{status:'unknown',source:'none',reason:'not_running'}`, probe failure → unknown with
  `probe_unavailable:process_engine_unavailable`, absent engine health → unknown (never healthy).
- Hardening (`runtime-app.process-hardening.ts`): pure gate matrix enforced before create/restart/start/exec/
  task and post-create inspect verification: non-root runAsUid/Gid, `privileged=false`, empty
  `capabilitiesAdd`, `capabilitiesDrop` includes `ALL`, `readonlyRootfs=true`, `noNewPrivileges=true`,
  `seccompProfile='RuntimeDefault'`, workload network only, no mounts/ports; spec tamper/unconfined/missing
  seccomp refused `hardening_not_applied` (`dependency: process-engine`, manual path) with container removed
  and row failed; config gates (`cosign_enforce_unavailable`/`egress_default_deny_unavailable`/
  `image_policy_unavailable`) preserved plus kill switch/quota/rate/allowlist; typed reasons include
  `run_as_root_forbidden`, `privileged_forbidden`, `capabilities_add_forbidden`, `capabilities_drop_required`,
  `readonly_rootfs_required`, `no_new_privileges_required`, `seccomp_profile_unsupported`, `network_mode_invalid`,
  `mounts_forbidden`, `ports_forbidden`.
- Policies persisted read/write: new `RuntimeAppProcessPolicyRepository` (CAS hardening revision first, then
  base policy upsert in transaction; conflict writes neither table) merges existing `runtime_app_process_policies`
    - hardening table; service procedures `processes.policy.get`/`processes.policy.update` validate/refuse
      weakening (`hardening_policy_weakening_forbidden`/`capabilities_drop_required` 412, details
      `{field, dependency:'process-policy', manualPath}`), optimistic `revision` conflict `row_version_conflict`
      409, tenant from claims, audit `processes.policy.get|update`; missing store 503 `runtime_store_unavailable`.
- Process lifecycle: `processes.create/get/list/stop/restart/logs/exec/tasks.run/tasks.get/start/signal`;
  `get`/`list` include additive `health`; `start` reclaims stopped/failed processes; `signal` allowlist
  SIGTERM/SIGKILL/SIGHUP/SIGINT/SIGUSR1/SIGUSR2/SIGSTOP/SIGCONT, persists stopped/stoppedAt/containerId null
  when engine reports exited after terminating signal, best-effort container cleanup, audit/events; restart
  failures mark row failed/clear containerId; TTL expire clears containerId; active-child quota enforced on
  start/restart (self excluded) with 429 `quota_exceeded`; typed `process_engine_unavailable` 503 details
  `{dependency:'process-engine', manualPath}` for new engine paths (legacy create/stop/restart/exec/task keep
  `engine_unavailable` reason with same dependency details); `signal_unsupported` 412 `docker-engine`.
- Procedures/protocol/SDK: +4 procedures (`processes.policy.get` GET `/v1/processes/policy`,
  `processes.policy.update` POST `/v1/processes/policy`, `processes.start` POST `/v1/processes/{processId}/start`,
  `processes.signal` POST `/v1/processes/{processId}/signal`) and new schemas (`runtimeProcessHealth`,
  `runtimeProcessPolicy`, `runtimeProcessPolicyUpdateInput`, `runtimeProcessSignal`), additive
  `runtimeProcess.health`; domain routes `/app/v1/runtime/processes/policy` GET/POST, `.../start`,
  `.../signal`; node-agent controller/gateway/service/transport + idempotency/scopes updated; contracts
  registry, OpenAPI/JSON Schema/vectors/fake-agents/SDK client/public-types/API.md/`docs/protocol/runtime-v1.md`
  regenerated.

### 4. K8s/Nomad runtime door + NetworkPolicy/PDB/egress provisioning

- New `apps/api/tier/runtime/src/modules/deployment/services/runtime-door-provisioning/`:
    - `runtime-door.rules.ts`: ownership labels (org/project/service/deployment/environment/workload, sanitized
      <=63), DNS-1123/Nomad names, namespace binding (`namespace_not_allowed`), hardened Deployment/Service/Job
      builders, NetworkPolicy default-deny Ingress+Egress with egress derivation (`none` deny-all; `static`
      validated IPv4 CIDRs, refuses 0.0.0.0/0/empty; `platform` DNS + project sibling + optional static CIDRs;
      rejects unsupported fields; `none`+dnsResolvers refused `egress_policy_invalid`), PDB validation (exactly
      one of minAvailable/maxUnavailable, 0–100% including 100%, numeric <= replicas, 0-replica rules,
      `pdb_invalid`/`pdb_replicas_unknown`), Nomad groups/tasks/services/constraints/hardening builder,
      runtime-door manifest decoration.
    - `kubernetes-runtime-door.adapter.ts` / `nomad-runtime-door.adapter.ts`: real K8s server-side apply/get/
      delete (UID precondition, 404 tolerant, status parsing, auth/CA), Nomad submit with `EnforceIndex`
      CAS/get/deployment/allocations/delete/status; injectable fetch; missing config credentials typed
      `dependency_missing` naming `KUBERNETES_API_URL`/`KUBERNETES_TOKEN`/cluster registry/`NOMAD_ADDR`/
      `NOMAD_TOKEN`/host-path + manual kubectl/nomad paths; runtime door DaemonSet+ConfigMap apply for K8s;
      Nomad host volume persisted refusal `nomad_host_volume_unavailable` dependency `NOMAD_RUNTIME_HOST_VOLUME`
      manual path (never fake provisioned).
    - Service/repository: persisted resource mapping UID/generation/resourceVersion/specHash/revision/status
      (`pending|provisioned|active|failed|deleted|unknown|refused`), operation ledger idempotency key+requestHash
      replay/conflict, apply/update/delete/reconcile/status, update pruning stale removed resources with
      external delete + deletion failure honesty, K8s Job spec change delete+recreate (immutable fields),
      ownership conflict refusal, namespace isolation, tenant principal validation (`invalid_principal`/
      `tenant_scope_mismatch`), partial failure persistence, upsert CAS conflict propagation, runtime door
      reconcile zero rows refused `no_runtime_door_resources`, hostPath env port + raw env fallback.
    - Extended `runners/kubernetes/kubernetes-api-client` kinds/paths for jobs/cronjobs/networkpolicies/
      poddisruptionbudgets/daemonsets/configmaps (+spec).
- No protocol/BFF changes; service not yet called by workflow/module until primary applies wiring snippet.

### 5. Orphan/TTL GC + port-lease GC + app health auto-probe/report

- GC (`runtime-app.gc.{rules,repository,service,worker}.ts`): `RuntimeAppGcWorker` `ServiceLifecycle`
  env `RUNTIME_APP_GC_{ENABLED,INTERVAL_MS,BATCH_LIMIT,MAX_BATCHES,LEASE_MS,EVENT_RETENTION_HOURS}`;
  dry-run estimate + apply; singleton lease CAS with renewal per batch/row, stale takeover, lease-loss stop
  with `gc_lease_lost` (`dependency: gc-lease`), honest partial/failed run counts on mid-run errors; run
  ledger `runtime_app_gc_runs`; audit rows in `runtime_app_audit_events`; bounded targets:
    - processes TTL guarded stop/remove; orphan child containers only when `deployer.child=true` +
      `managed_reason=runtime_app_child` and ownership labels match (paginated ownership scan keyset
      `(createdAt,id)` only rows with containerId, no permanent 5000-row disable; foreign labels never touched);
    - jobs TTL expire + attempts expired; tasks TTL failed; storage/secret leases expired; events retention
      pruned bounded; schedule runs reconciled only for Docker runs (external provider/name/uid runs excluded so
      K8s/Nomad external runs are never corrupted; linked terminal/missing jobs mapped honestly);
    - port leases keyset pagination `(expiresAt,id)` no starvation; guarded expire; owner-alive via process
      row + engine inspect; conflict probe; remote `nodeId != localNodeId` preserved with
      `node_admin_transport_unavailable` dependency `node-admin-transport`; probe/engine failure skips
      honestly; dry-run applies same safe probes without mutation.
- Health probe (`runtime-app.health-probe.{rules,repository,service,worker,node-gateway}.ts`):
  `RuntimeAppHealthProbeWorker` `ServiceLifecycle` env `RUNTIME_APP_HEALTH_PROBE_{ENABLED,INTERVAL_MS,
BATCH_LIMIT,LEASE_MS,FAILURE_THRESHOLD,RECOVERY_THRESHOLD,TIMEOUT_MS}`; per-deployment targets from
  deployments/services; per-target lease CAS + slot idempotency unique `(deployment_id, slot_key)`; live
  `AppHealthProbePort` via node-agent admin socket (`NODE_AGENT_ADMIN_SOCKETS`/`NODE_AGENT_ADMIN_SOCKET`,
  mesh `probe.exec`), missing/unreachable socket → `unknown` with `node_admin_transport_unavailable`
  dependency `node-admin-transport` + manual path (never healthy, unknown resets counters/does not count as
  failure); explicit unhealthy/healthy failure/recovery thresholds with `first|changed|unchanged` transitions;
  persisted `runtime_app_health_probe_runs` + state; `AppHealthReportPort` live HTTP signed workload report to
  health domain `/app/v1/health/report` (`httpAppHealthReportPort` via `PlatformSecret`, origin
  `DEPLOYER_APP_ORIGIN_HEALTH`/`HEALTH_SERVICE_URL`); absent/unconfigured/refused report recorded
  `refused` with `health_report_unavailable: dependency health-report-endpoint; manual path ...`; optional
  notification port absent/refused recorded `notification_unavailable: dependency notification-hook; manual
path ...`; internal events `app.health.probe`/`app.health.status.changed` + audit rows; store failure
  503 `runtime_store_unavailable`.

## New / changed procedures, fields, scopes, vectors

- **Procedures:** 64 → **68** (+4): `processes.policy.get` (GET `/v1/processes/policy`, scope
  `processes.read`), `processes.policy.update` (POST `/v1/processes/policy`, scope `processes.write`,
  mutation), `processes.start` (POST `/v1/processes/{processId}/start`, scope `processes.write`, mutation),
  `processes.signal` (POST `/v1/processes/{processId}/signal`, scope `processes.write`, mutation). No new
  scopes/features.
- **Fields/schemas:** additive optional `runtimeProcess.health`; new `runtimeProcessHealth`,
  `runtimeProcessPolicy`, `runtimeProcessPolicyUpdateInput`, `runtimeProcessSignal`; JSON Schema definitions
  88 → **92** (+4, 93 files with manifest); OpenAPI regenerated (68 operations / 61 paths distinct static
  `/api/v1/processes/policy` vs `{processId}`).
- **Protocol vectors:** 187 → **199** (+12: success/error/auth vectors for the 4 procedures); fake-agent
  handlers added in `packages/contracts/runtime-protocol/src/fake-agent.ts` and
  `packages/runtime-sdk/src/testing/fake-agent.ts`; SDK contract/client/public-types/index/API.md updated;
  `docs/protocol/runtime-v1.md` updated procedure table + §4.12.
- **Coverage:** `check-registry-coverage.ts --json` exit 0, 68 procedures / 199 vectors / 0 issues;
  conformance `--fake-agent --json` 199/199 pass; drift in sync; `generate-api-reference.ts --check` exit 0.

## Typed refusals / external dependencies / degraded paths

- **Jobs:** `unsupported_job_kind`/`invalid_job_payload` → `job-executor` + manual path (permanent);
  node-targeted job → `job_executor_unavailable`/`node_agent_executor_unavailable` → `node-admin-transport`
    - `NODE_AGENT_ADMIN_SOCKETS`/`NODE_AGENT_ADMIN_SOCKET` manual path (no node-agent admin job procedure exists
      yet); engine outage → `process_engine_unavailable`/`process_engine_*` → `process-engine` + Docker/DOCKER_HOST
      manual path (retryable); `image_unavailable` → `deployment-image`; `job_failed`/`job_timed_out`;
      `kill_switch_enabled` → `process-kill-switch`; lease conflicts `lease_lost`, `stale_worker_result`,
      `job_already_completed`, `job_already_failed`; store 503 `runtime_store_unavailable`.
- **Schedules:** `schedule_executor_dependency_missing` (412) with dependency
  `kubernetes-cluster-credentials`/`kubernetes-cluster`/`kubernetes-namespace`/`NOMAD_ADDR`/`NOMAD_TOKEN`/
  `nomad-config` + manual path/provider; `namespace_not_allowed`; `ownership_conflict`;
  `schedule_executor_upstream_failed`/`schedule_executor_timeout` 503 retryable; `image_unavailable`;
  `schedule_advance_conflict`; external sync dependency refusals leave runs enqueued `externalStatus: unknown`.
- **Processes:** hardening gate reasons `run_as_root_forbidden`, `privileged_forbidden`,
  `capabilities_add_forbidden`, `capabilities_drop_required`, `readonly_rootfs_required`,
  `no_new_privileges_required`, `seccomp_profile_unsupported`, `network_mode_invalid`, `mounts_forbidden`,
  `ports_forbidden` (`dependency: process-policy`); policy weakening `hardening_policy_weakening_forbidden`/
  `capabilities_drop_required` (`process-policy`); inspect mismatch `hardening_not_applied`
  (`process-engine`); `process_engine_unavailable` (`process-engine`, manual path); legacy `engine_unavailable`
    - details; `signal_unsupported` (`docker-engine`); `quota_exceeded` 429; `process_not_running`;
      `row_version_conflict` 409; `runtime_store_unavailable` 503; `invalid_argument` 400; foreign 404.
- **Doors:** `namespace_not_allowed` (`kubernetes-namespace`/`NOMAD_NAMESPACE`), `namespace_invalid`,
  `name_invalid`, `ownership_conflict`, `egress_policy_invalid` (`egress-policy`), `pdb_invalid`,
  `pdb_replicas_unknown`, `invalid_config`, `mapping_scope_mismatch`, `tenant_scope_mismatch`,
  `invalid_principal` (`principal`), `no_runtime_door_resources`, `idempotency_conflict`,
  `revision_conflict`, `runtime_door_invalid`, `unsupported`; dependency missing names `KUBERNETES_API_URL`,
  `KUBERNETES_TOKEN`, `kubernetes-cluster-registry`, `kubernetes-cluster-id`, `kubernetes-namespace`,
  `kubernetes-runtime-door-host-path`, `NOMAD_ADDR`, `NOMAD_TOKEN`, plus manual kubectl/nomad/host-path paths;
  host-volume refusal `nomad_host_volume_unavailable` dependency `NOMAD_RUNTIME_HOST_VOLUME`.
- **GC/health:** `gc_lease_held` 409; `gc_lease_lost`; `runtime_store_unavailable` (`platform-database`);
  partial/refusal dependency codes `process_engine_unavailable`, `node_admin_transport_unavailable`,
  `owner_alive_probe_unavailable`, `port_conflict_probe_unavailable`, `orphan_remove_failed`,
  `orphan_ownership_scan_truncated`; health unknown reasons `node_admin_transport_unavailable` (dependency
  `node-admin-transport` + manual path), `probe_container_not_found`, `probe_starting`, `probe_unknown`,
  `probe_port_unavailable`, `probe_port_failed`; report refusal `health_report_unavailable` dependency
  `health-report-endpoint`/`platform-secret`; notification refusal `notification_unavailable` dependency
  `notification-hook`.

External deps absent / degraded: live Docker/K8s/Nomad/Postgres migrations are exercised via injected
fakes/static SQL only; node-agent admin job execution procedure absent → typed `node-admin-transport` refusal
for node-targeted jobs; health domain POST only when origin/platform secret configured (otherwise honest
`refused`, runtime probe history/state still persisted); runtime-door provisioning not invoked by deployment
workflow until primary wires module/callers; K8s Job change handled delete+recreate; Nomad seccomp relies on
Nomad/Docker driver default; Docker exec user capture limitation remains in shared `packages/docker` API.

## Validation actually run (targeted only; no tsc/build/install/turbo/whole-workspace/root lint)

Final post-fix validation pass in this worktree (`PATH="$HOME/.bun/bin:$PATH"`):

- Schema: `cd packages/schema && bun --bun vitest run src/global/runtime/runtime-app-g04-migrations.spec.ts
src/global/runtime/runtime-app-schedule-dispatch-migration.spec.ts
src/global/runtime/runtime-app-process-hardening-migration.spec.ts
src/global/runtime/deployment-runtime-provisioning-migration.spec.ts
src/global/runtime/runtime-app-gc-health-probe-migration.spec.ts src/global-migrations.spec.ts`
  → **6 files / 42 tests passed**. (`table-ownership.spec.ts` currently fails pre-existing/environment-only
  `Failed to resolve entry for package "@deployer/contracts-common"` before H02 entries are applied; primary
  applies barrels/ownership together.)
- Contracts runtime-app: `cd packages/contracts/runtime-app && bun --bun vitest run` → **11 files / 106 tests
  passed**.
- Runtime protocol: `cd packages/contracts/runtime-protocol && bun --bun vitest run src/conformance.spec.ts
src/vector-schema.spec.ts src/drift.spec.ts src/openapi.spec.ts` → **4 files / 33 tests passed**.
  From worktree root with `--tsconfig-override /private/var/folders/ww/y_lt5z4s2793_9tr71_1rn0r0000gp/T/opencode/h01-tsconfig.json`:
  `packages/contracts/runtime-protocol/scripts/check-drift.ts` → exit 0 in sync;
  `conformance.ts --fake-agent --json` → exit 0 **199/199** pass;
  `scripts/g05/check-registry-coverage.ts --json` → exit 0 **68 procedures / 199 vectors / 0 issues**.
- Runtime SDK: `cd packages/runtime-sdk && bun --bun vitest run` → **14 files / 148 tests passed** (timing
  sensitive fake-agent spec passed alone and in clean rerun; concurrent heavy-suite run saw 2 transient
  timing failures); `bun --bun scripts/generate-api-reference.ts --check` → exit 0.
- Runtime tier: `cd apps/api/tier/runtime && bun --bun vitest run src/modules/runtime-app
src/modules/deployment/services/runtime-door-provisioning src/modules/schedule-executors
src/modules/runners/kubernetes/kubernetes-api-client/kubernetes-api-client.spec.ts
src/modules/runners/base/workload-hardening.spec.ts
src/modules/runners/kubernetes/kubernetes-manifests/kubernetes-manifests.spec.ts
src/modules/runners/kubernetes/kubernetes-manifests/kubernetes-manifests.hardening.spec.ts
src/modules/runners/kubernetes/kubernetes-runtime-runner/kubernetes-runtime-runner.service.spec.ts`
  → **46 files / 506 tests passed**; `bun --bun vitest run src/modules/runners/nomad` → **4 files / 28 tests
  passed** (combined **50 files / 534 tests passed**).
- Node-agent: `cd apps/api/tier/node-agent && bun --bun vitest run --hookTimeout=120000
src/modules/runtime/services/runtime-process-hardening.service.spec.ts
src/modules/runtime/controllers/runtime-g04.controller.spec.ts
src/modules/runtime/controllers/runtime.controller.spec.ts
src/modules/runtime/services/runtime-g04.services.spec.ts
src/modules/runtime/services/runtime-domain-gateway.service.spec.ts
src/transport/runtime-transport.spec.ts src/transport/runtime-foundation.spec.ts`
  → **7 files / 76 tests passed** (transport/foundation boot hooks are slow; failing only when run
  concurrently with heavy suites; pass alone).
- Earlier worker runs (pre-fix): schema migration specs, contracts protocol registry, SDK, runtime-tier
  runtime-app/process/schedule/jobs/GC/health/doors, node-agent process/transport specs; all fix-round
  targeted specs re-run green (process 6 files/51, schedule+jobs 10 files/104, doors 4 files/55, GC/health
  3 files/50, plus final combined runs above).
- Formatting: touched TS files formatted with targeted `bun fmt <files>` by workers; SQL excluded (Bun
  formatter has no SQL parser). No root-wide format/lint; no tsc/build/install/turbo.

## Blockers / primary follow-ups

1. Apply schema barrel/service barrel/ownership snippets above together, then run `table-ownership.spec.ts`,
   `service-barrels.spec.ts` and schema global specs. `table-ownership.spec.ts` currently fails on
   pre-existing `@deployer/contracts-common` resolution in this source-mode worktree.
2. Apply `apiEnvSchema` `KUBERNETES_RUNTIME_DOOR_HOST_PATH` snippet; apply deployment module providers for
   runtime-door provisioning and wire `applyDeployment`/`reconcileDeployment`/`deleteDeployment` (and runtime
   door provision/reconcile) into the K8s/Nomad deployment path or an operator surface. Until then the
   provisioning service/adapters are real and tested but unreachable in production.
3. Set `DEPLOYER_APP_ORIGIN_HEALTH`/`HEALTH_SERVICE_URL` (and ensure `PlatformSecret`) for health-domain report
   POSTs; absent origin records honest `refused` while runtime probe history/state persists. Set `MESH_NODE_ID`
   for GC local/remote port-lease ownership.
4. After primary builds workspace deps, rerun protocol/sdk scripts without `--tsconfig-override` (source-mode
   lacks `@deployer/orpc-utils` dist in this worktree) and run repository gates (`check-access-requirements`,
   `check-contract-errors`/`implementations` for the 4 new runtime-app procedures — node-agent controller
   implements them, BFF contract untouched).
5. No live Postgres migrations were applied (static SQL/Drizzle parity only); no live Docker/K8s/Nomad/health
   network calls (injected fetch/fake clients/engines). Known honest limitations: node-agent admin job
   execution absent → typed `node-admin-transport` refusal for node-targeted jobs; schedule external target
   columns (`external_cluster_id/namespace/datacenter/job_name`) are persisted/used but not exposed in the
   public schedule create/update contract (default registry/env targets used); Docker exec user capture not
   supported by shared `packages/docker`; Nomad default seccomp profile relies on driver default.
6. Optional product UI/BFF follow-ups (no shared UI/shell edits made): dashboard views for GC runs, health
   probe history, process policies, job attempts/tasks, external schedule runs; operator procedure for runtime
   door provisioning/reconcile if desired (requires runtime contract/BFF/dashboard wiring, separate from H02
   runtime-app protocol).

## Commit plan

None — manager and workers never commit or push; primary integrates, validates, commits and pushes.
Suggested grouping if useful: (1) schema 0324–0327 + Drizzle/specs/barrel+ownership snippets; (2) contracts/
protocol/SDK/vectors/docs for 4 process procedures; (3) runtime-app jobs/schedules/process/GC/health/doors +
runtime-app.module wiring; (4) node-agent process procedures/transport; (5) `docs/feature-wave/H02-integration.md`.
