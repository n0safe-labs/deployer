# I05 — Release safety, SRE & recovery: integration handoff

Bundle **I05** of the I-wave (`docs/feature-wave/I00-roadmap.md`): SLO burn-rate
auto-rollback; verify-before-flip smoke gate + traffic shadowing; actual-state drift
detection + auto-reconcile; platform/global Postgres PITR restore planner/dry-run;
project-wide time machine.

Worktree `/Users/mathis/.local/share/opencode/worktree/iwave`, branch `iwave`, base
`7e403e6b8` (includes H-wave). No manager/worker committed or pushed. Primary applies
shared wiring below and owns commits/pushes.

## Slots, tables and migrations

I05 owns slots **0388–0392** (`20261216022900`–`20261216023300`, one minute per slot).
All five slots are used; none unused.

| Slot | Migration | Tables (owner) |
| ---- | --------- | -------------- |
| 0388 | `20261216022900_0388_slo_rollback` | `slo_rollback_policies`, `slo_rollback_actions` (`runtime`) |
| 0389 | `20261216023000_0389_release_gate` | `release_gate_runs`, `traffic_shadow_policies`, `traffic_shadow_states` (`runtime`) |
| 0390 | `20261216023100_0390_drift_reconciliation` | `fleet_drift_policies`, `fleet_drift_reports`, `fleet_drift_actions` (`fleet`) |
| 0391 | `20261216023200_0391_platform_pitr` | `platform_pitr_config`, `platform_base_backups`, `platform_wal_segments`, `platform_restore_points`, `platform_pitr_events` (`runtime`) |
| 0392 | `20261216023300_0392_project_time_machine` | `project_config_snapshots`, `project_config_restore_points` (`project`) |

Migrations are idempotent (`IF NOT EXISTS`, `--> statement-breakpoint`) and match the
Drizzle definitions. No existing migration edited. No existing shared file modified by
I05.

## Feature summaries

### 1. SLO burn-rate auto-rollback (`runtime`, observability)

Paths under `apps/api/tier/runtime/src/modules/observability/slo-rollback/`:
`slo-rollback.{rules,errors,ports,executor,repository,service,worker,authz,controller,module}.ts`
+ specs; contract `packages/contracts/runtime/modules/observability/slo-rollback.ts`;
schema `packages/schema/src/global/runtime/slo-rollback.ts` + migration + migration spec.

- Persisted per `(organizationId, serviceId, environment)` policy: `enabled`,
  `objective {metric, comparator, threshold, target}`, `windows[{windowSeconds, burnRateThreshold}]`,
  `cooldownSeconds`, `minRequests`, `maxRollbacksPerDeployment = 1` (DB check + API literal 1).
- Real source: `service_metric_samples` scoped by organization/service/environment/metric/window.
  Zero samples → outcome `insufficient_data` with null burn rates; DB failure propagates,
  never fabricated healthy/zero.
- Burn math reimplemented in pure rules (BFF not imported); multi-window burn breach +
  `minRequests`; cooldown; duplicate claim refused; partial unique index
  `slo_rollback_actions_one_per_deployment_uidx` on `(organization_id, from_deployment_id)
  WHERE rollback_attempt = true AND from_deployment_id IS NOT NULL` guards max one rollback
  per deployment.
- Executor resolves current + prior successful deployment and calls real
  `DeploymentService.rollbackDeployment(current.id, prior.id, null, reason, 'operator')`
  (replays sealed prior manifest). Outcomes persisted
  `rollback_claimed → rollback_queued | rollback_refused | rollback_failed`; action ledger
  is the audit/event trail, deployment rollback events still fire.
- Worker `SloRollbackWorker` sleep-first, env `OBSERVABILITY_SLO_ROLLBACK_ENABLED`,
  `OBSERVABILITY_SLO_ROLLBACK_INTERVAL_MS`, `OBSERVABILITY_SLO_ROLLBACK_LIMIT`.
- Contract `sloRollbackRouter`: 7 procedures at `/observability/slo-rollback/...`
  (`policyList`, `policyGet`, `policyCreate`, `policyUpdate`, `policyDelete`, `evaluate`,
  `status`). Controller: `requireAuth()` + exactly one `accessDelegated(reason)`; tenant
  assertion before lookup, project role after org/service scope; cross-tenant negatives.
- Typed refusal: ORPC `SLO_ROLLBACK_REFUSED` (409) payload codes
  `policy_exists | invalid_policy | rollback_already_attempted | insufficient_data`
  (plus standard domain errors). Outcomes: `disabled | insufficient_data |
  min_requests_not_met | no_breach | cooldown_active | max_rollbacks_reached |
  no_rollback_target | rollback_claimed | rollback_queued | rollback_refused | rollback_failed`.

### 2. Verify-before-flip smoke gate + traffic shadowing (`runtime`, deployment)

Paths under
`apps/api/tier/runtime/src/modules/deployment/services/release-gate/` and
`.../traffic-shadow/` + specs/transports; contract
`packages/contracts/runtime/modules/deployment/release-gate.ts`; schema
`packages/schema/src/global/runtime/release-gate.ts` + migration + migration spec.

- Smoke gate checks: HTTP (method/path/status/body/timeout/retries), TCP connect, script
  (Docker exec or one-shot container inside candidate; never on API host). Live transports
  use real `fetch`, `node:net`, `DockerEngine`; injectable Effect tags for tests. Candidate
  target accepts `{containerName, network, port}` (Docker) or `{swarmServiceName, network,
  port}` (Swarm); empty checks persist `not_configured` and block; invalid/missing target
  or check failure persists `refused/failed`; no fake pass.
- Gate API: `ReleaseGateService.run(...)` persists run keyed deployment/organization;
  `assertGatePassed(deploymentId)` / `evaluateGate(deploymentId)` return typed refusal
  `SmokeGateFailed` (`code: smoke_gate_failed`) or `SmokeGateNotRun` (`code:
  smoke_gate_not_run`, statuses `not_run | not_configured | refused | pending | running`).
  Runner/workflow snippets below invoke before any weight flip/canary ramp; gate results
  are persisted on release.
- Shadowing: persisted `(organizationId, serviceId, environment)` policy
  (`enabled`, `samplePercent`, `candidate`, `methods`, `pathPrefix`, `headerMatches`);
  state/descriptor table. Pure descriptor shape matches Traefik mirroring
  `{ mirroring: { service, mirrors: [{ name, percent }] } }`; live resolver verifies URL/
  Docker container/swarm service before persisting `configured`, otherwise `refused` typed.
  No observation source exists today → observation persists `status: 'unknown'` with
  `mirroredRequests: null`, `totalRequests: null` and refuses typed
  `observation_source_unavailable`; never zero.
- Contract `releaseSafetyContract` = `{ releaseGate, trafficShadow }`, 4 + 5 procedures at
  `/deployments/{deploymentId}/release-gate...` and `/services/{serviceId}/traffic-shadow...`.
  Controllers: `requireAuth()` + exactly one `accessDeferred(reason)`; deployment/service
  project scope resolved from stored rows; project access + platform-operator bypass.
- Typed refusals: ORPC codes `RELEASE_GATE_REFUSED`, `SMOKE_GATE_FAILED`,
  `SMOKE_GATE_NOT_RUN`, `TRAFFIC_SHADOW_REFUSED` (payloads carry code/reason/dependency/
  manualPath where applicable) + storage/domain errors. Refusal codes include
  `deployment_scope_mismatch`, `candidate_target_*`, `check_plan_invalid`, `too_many_checks`,
  `http_target_*`, `tcp_target_*`, `script_target_*`, `script_adapter_failed`, `check_refused`,
  `not_configured`; shadow `shadow_policy_invalid`, `shadow_target_invalid|unavailable|
  unsupported`, `shadow_disabled`, `observation_source_unavailable`, `observation_invalid`.
- Degraded: no Docker/swarm candidate target → script check refused; shadow target missing
  at upsert refused (not persisted), at descriptor read state `refused`; no observation
  source → `unknown` + null counts.

### 3. Actual-state drift detection + auto-reconcile (`fleet`)

Paths beside untouched pure detector under
`apps/api/tier/fleet/src/modules/fleet/services/drift-reconciliation/`:
`drift-reconciliation.{errors,rules,ports,repository,test-fakes,controller,module}.ts`,
`drift-reconcile.{service,scheduler}.ts` + specs; contract
`packages/contracts/fleet/modules/drift-reconciliation/{schemas,contract,index}.ts`;
schema `packages/schema/src/global/fleet/drift-reconciliation.ts` + migration + migration
spec. Existing `drift-reconciliation.service.ts/.spec.ts` untouched.

- Desired: latest successful deployment per `(serviceId, environment)` joined with `services`
  (fleet-readable `deployments`/`services`); actual: running Docker containers and Swarm
  services labels `deployer.managed=true`, `managed_reason=deployment_execution`,
  `service_id`, `deployment_id`, `environment`, `image_ref`, `project_id`. Maps into the
  pure `DriftReconciliationService.reconcile(...)`.
- Per `(organizationId, environment)` policy: mode `alert | reconcile | ignore`,
  `cooldownSeconds`, pause lease owner/expiry/reason, `rowVersion`; CAS pause/cooldown claim.
  Persisted `fleet_drift_reports` and `fleet_drift_actions` ledger with unique
  `(report_id, service_id)` action guard, counts, per-service drift/outcome/refusal, triggered
  deployment id. Audit via persisted ledger + `NodeEventPort` outbox events
  `fleet.drift.scan.completed`, `fleet.drift.policy.updated/paused/resumed`.
- Live reconcile: `SystemActorClients` + `PlatformSecret` signed system claim
  (`fleet-drift-reconcile`) → runtime `deploymentPeerContract.triggerAsSystem`; records real
  triggered deployment id. Missing Docker/runtime -> typed refusal persisted, cooldown
  consumed where action attempted, no fake clean/success.
- Scheduler `DriftReconcileScheduler`: `EffectHost` loop + `ControlPlaneLeaderService`
  lease `fleet/drift-reconcile-scheduler`; sweeps org/env scopes derived from data, system
  actor `system:drift-reconcile-scheduler`, never silently default org.
- Contract `driftReconciliationContract`, prefix `/drift-reconciliation`, 9 procedures:
  `getPolicy`, `listPolicies`, `setPolicy`, `pausePolicy`, `resumePolicy`, `scan`,
  `listReports`, `getReport`, `listActions`. Reads `requireAuth()` +
  `accessRequired(Cluster.can('read'))`; mutations add
  `accessRequired(Cluster.can('operate'))` + `requirePlatformRole([...CLUSTER_OPERATOR_ROLES])`.
  Repository filters by organization; negative cross-tenant tests cover reads, scan, policy
  mutation.
- Typed refusals: ORPC `DRIFT_REFUSED` (424) codes `docker_actual_state_unavailable`
  (`dependency: docker-engine`), `runtime_trigger_unavailable`, `runtime_trigger_failed`
  (`dependency: runtime-deployment-trigger`) with `manualPath`, `reportId`, `actionId`;
  `DRIFT_CONFLICT` (409) `policy_row_version_conflict`, `pause_lease_held`,
  `policy_already_exists`; plus `FleetInvalid/FleetNotFound/StorageFailure`.
- Degraded: Docker list failure -> persisted report `refused` + scan throws typed refusal
  with reportId; runtime trigger failure -> action `refused`, report `partial|refused`,
  cooldown consumed, scan throws with reportId/actionId; missing `NodeEventPort` skips
  outbox event, persisted report/action rows remain authoritative.

### 4. Platform/global Postgres PITR planner/dry-run (`runtime`, database)

Paths under
`apps/api/tier/runtime/src/modules/database/platform-db-backup/pitr/`:
`platform-pitr.{rules,errors,refused.error,dependency-missing.error,config.port,command.port,docker.port,repository,service,controller,module}.ts`
+ specs; contract `packages/contracts/runtime/modules/platform-db-pitr.ts`; schema
`packages/schema/src/global/runtime/platform-pitr.ts` + migration.

- Persisted ledger/config: singleton `platform_pitr_config`; `platform_base_backups`
  (`timeline`, `system_identifier`, LSNs, storage key, checksum, size, first/last WAL segment,
  status, prune); `platform_wal_segments` (`timeline+segment` unique, status
  `archived|missing|pruned`); `platform_restore_points` (status
  `planned|verified|completed|failed|rolled_back`, target time, base, plan/verification/
  cutover JSONB, refusal fields, volumes, actor/confirmedBy, timestamps);
  `platform_pitr_events` audit ledger (`configure|archive_sync|retention|plan|verify|cutover`).
- Injected adapters: `PlatformPitrCommandPort`, `PlatformPitrDockerPort`,
  `PlatformPitrConfigPort` (live implementations wrap Docker one-shot containers and reuse
  global connection config; tests inject fakes via Effect DI / `new .live`).
- Operations: `status`, `configure`, `listBaseBackups`, `listWal`, `history`, `events`;
  `retentionPlan` (pure base/WAL keep/prune from persisted rows/config; no deletion);
  `planRestore` dry-run (scans archive through adapters, syncs base/WAL rows, verifies base
  archive + manifest + required WAL segments, plans recovery target/timeline/LSN, persists
  `planned` restore point + audit); `verifyRestore` (scratch volume, base unpack, recovery
  container startup, timeline/system-id/canary probes through command adapter, cleanup,
  persists `verified|failed`); `cutover` requires `confirm: true` + `verified` point, invokes
  Docker adapter, preserves previous volume, persists `completed`, timeline/system id/
  confirmedBy + audit; otherwise typed refusal.
- Contract `platformPitrContract`, prefix `/platform-db/pitr`, 10 procedures:
  `status`, `configure`, `baseBackups`, `wal`, `retentionPlan`, `restorePlan`, `verifyRestore`,
  `cutover`, `history`, `events`. Controller: `requireAuth()` +
  `requirePlatformRole([...PLATFORM_DB_BACKUP_ROLES])` + exactly one `accessDeferred(reason)`.
- Typed refusals: ORPC `PLATFORM_PITR_DEPENDENCY_MISSING` (424) dependency codes
  `archive_volume_missing`, `base_backup_unavailable`, `wal_archive_unavailable` with
  dependency/manualPath/reason; ORPC `PLATFORM_PITR_REFUSED` (409) codes `target_invalid`,
  `target_out_of_window`, `verification_failed`, `probe_failed`, `cutover_unconfirmed`,
  `cutover_not_verified`, `cutover_failed`, `cutover_target_unavailable`,
  `restore_point_not_found`, `restore_point_conflict`, `config_unavailable`, `config_invalid`.
- Degraded: archive sync derives base rows only when archive files/manifest exist; missing
  base/WAL/target window refuses typed; adapter failures persist failed ledger row + refusal;
  live cutover refuses `cutover_target_unavailable` for bind mounts/unresolved swarm tasks and
  keeps live DB untouched; scratch volume retained after successful verification (cleanup
  policy not added); rollback endpoint/scheduler not shipped (ledger supports `rolled_back`,
  previous volume preserved, manual rollback path named).

### 5. Project-wide time machine (`project`, config-history)

Paths under `apps/api/tier/project/src/modules/config-history/`:
`domain/project-snapshot{,.spec}.ts`, `domain/project-time-machine.errors.ts`,
`repositories/project-snapshot{,-restore}.repository.ts`,
`services/project-time-machine.service{,.spec}.ts`,
`controllers/project-time-machine.controller.ts`, `project-time-machine.module.ts`;
contract `packages/contracts/project/modules/config-history.ts`; schema
`packages/schema/src/global/project/project-snapshot.ts` + migration + migration spec.
Existing config-history per-resource files untouched.

- Persisted `project_config_snapshots` (org/project, captured_at, source
  `manual|scheduled|config_write|restore|pre_restore`, redacted canonical JSONB,
  snapshotHash, parent, actor, note) and `project_config_restore_points` (status
  `planned|previewed|running|completed|failed|rolled_back`, target_time, snapshot/pre-restore,
  plan/preview/applied/verification JSONB, refusal/error, requested/confirmed actors,
  timestamps).
- Whole-project redacted snapshot: project config, groups/settings/dependencies, environments
  + service-environments + env-variable rows, services/env maps/dependencies/release policies/
  service settings, project domains/mappings, project-owned preview config (service preview
  templates, env preview settings, preview variable overrides). Secrets/secret env vars are
  redacted via existing `redactSnapshot`/`redactEnvironmentMap`/restoreWithRedaction
  semantics; raw secrets never stored in snapshot JSONB.
- Operations: `captureSnapshot`, `listSnapshots`, `getSnapshot`, `diffAt` (snapshot id or ISO
  time T), `previewRestore` (read-only, returns diff + skippedSecrets), `restore` requires
  `confirm: true`; pre-captures `pre_restore` snapshot, applies via feature-owned
  transactional project manifest writer (`ProjectSnapshotRestorePort`, single `ProjectDb`
  transaction mirroring manifest write semantics), redacted leaves stay at current live
  values and are returned in `skippedSecrets`, added rows not deleted
  (`skippedRemovals`), persists restore point status and verification, records activity feed
  audit best-effort. Apply failure persists `status: 'failed'`, error, refusal fields.
- Contract `projectTimeMachineContract`, 7 procedures at `/projects/config-history/...`:
  `capture`, `list`, `get`, `diff`, `previewRestore`, `restore`, `restorePoints`. Controller:
  `requireAuth()` + exactly one `accessDeferred(reason)`; tenant from
  `currentOrganizationId()`; read access (`read`) for list/get/diff/preview, admin for
  capture/restore via `assertProjectAccess`; cross-tenant negative tests included.
- Typed refusals: `ProjectSnapshotNotFound` (`not_found`, code `snapshot_not_found`),
  `ProjectRestoreUnconfirmed` (`validation`, code `restore_unconfirmed`),
  `ProjectSnapshotInvalid` (`validation`, code `snapshot_invalid`), `ProjectRestoreConflict`
  (`conflict`, code `restore_conflict`).
- Degraded: fleet-owned preview lifecycle/binding tables (`pull_request_previews`,
  `preview_secret_bindings`, `preview_dependency_bindings`, `preview_protection_bindings`)
  are not captured/restored; previews response lists these as `degraded` entries by name.
  Project manifest apply writer does not cover env-variable rows/domain mappings/group
  settings, so feature-owned transactional restore handles them. Removal is skipped and
  reported, matching manifest “removal never deletes” rule.

## Shared wiring snippets (primary applies)

### Schema barrels, ownership, service barrels

```ts
// packages/schema/src/global/runtime/index.ts
export * from './slo-rollback'
export * from './release-gate'
export * from './platform-pitr'

// packages/schema/src/global/fleet/index.ts
export * from './drift-reconciliation'

// packages/schema/src/global/project/index.ts
export * from './project-snapshot'
```

```ts
// packages/schema/src/ownership/table-ownership.ts — TABLE_OWNERSHIP additions
// runtime:
slo_rollback_policies: 'runtime',
slo_rollback_actions: 'runtime',
release_gate_runs: 'runtime',
traffic_shadow_policies: 'runtime',
traffic_shadow_states: 'runtime',
platform_pitr_config: 'runtime',
platform_base_backups: 'runtime',
platform_wal_segments: 'runtime',
platform_restore_points: 'runtime',
platform_pitr_events: 'runtime',
// fleet:
fleet_drift_policies: 'fleet',
fleet_drift_reports: 'fleet',
fleet_drift_actions: 'fleet',
// project:
project_config_snapshots: 'project',
project_config_restore_points: 'project',
```

```ts
// packages/schema/src/service/runtime/index.ts
export {
    sloRollbackActions,
    sloRollbackPolicies,
} from '../../global/runtime/slo-rollback'
export {
    releaseGateRuns,
    trafficShadowPolicies,
    trafficShadowStates,
} from '../../global/runtime/release-gate'
export {
    platformBaseBackups,
    platformPitrConfig,
    platformPitrEvents,
    platformRestorePoints,
    platformWalSegments,
} from '../../global/runtime/platform-pitr'

// packages/schema/src/service/fleet/index.ts
export {
    fleetDriftActions,
    fleetDriftPolicies,
    fleetDriftReports,
} from '../../global/fleet/drift-reconciliation'

// packages/schema/src/service/project/index.ts
export {
    projectConfigRestorePoints,
    projectConfigSnapshots,
} from '../../global/project/project-snapshot'
```

### Contracts

```ts
// packages/contracts/runtime/modules/observability/index.ts
import { sloRollbackRouter } from './slo-rollback'
export * from './slo-rollback'
// observabilityContract.router({ ..., sloRollback: sloRollbackRouter })

// packages/contracts/runtime/modules/deployment/index.ts
export * from './release-gate'

// packages/contracts/runtime/index.ts
export * from './modules/platform-db-pitr'
import { platformPitrContract } from './modules/platform-db-pitr'
import { releaseSafetyContract } from './modules/deployment'
// runtimeContract shape AND oc.router:
platformPitr: platformPitrContract,
releaseSafety: releaseSafetyContract,
```

```ts
// packages/contracts/runtime-contracts contract-surface test
// apps/api/tier/runtime/src/contract-surface.spec.ts
import {
    platformPitrContract,
    releaseSafetyContract,
} from '@deployer/runtime-contracts'
// contract = oc.router({ ..., releaseSafety: releaseSafetyContract, platformPitr: platformPitrContract })
// SLO rollback is inside observabilityContract (already composed).
```

```ts
// packages/contracts/fleet/index.ts
export * from './modules/drift-reconciliation'
import { driftReconciliationContract } from './modules/drift-reconciliation'
// fleetServiceContract shape AND oc.router:
driftReconciliation: driftReconciliationContract,
```

```ts
// packages/contracts/project/index.ts
export * from './modules/config-history'
import { projectTimeMachineContract } from './modules/config-history'
// ProjectServiceContractShape + projectServiceContract router:
configHistory: projectTimeMachineContract,
```

### Runtime modules / deployment rows

```ts
// apps/api/tier/runtime/src/app.module.ts
import { SloRollbackModule } from './modules/observability/slo-rollback/slo-rollback.module'
// RuntimeServiceModule imports: add SloRollbackModule (self-contained: DatabaseModule,
// DeploymentDomainModule, ProjectCoreModule; controller/repo/service/executor/worker).
```

```ts
// apps/api/tier/runtime/src/modules/deployment/deployment.module.ts
import { ReleaseGateModule } from './services/release-gate/release-gate.module'
import { TrafficShadowModule } from './services/traffic-shadow/traffic-shadow.module'
// DeploymentDomainModule imports: add ReleaseGateModule, TrafficShadowModule.

// apps/api/tier/runtime/src/modules/runners/runners.module.ts
// imports: add ReleaseGateModule, TrafficShadowModule (so runners can yield services).
```

```ts
// apps/api/tier/runtime/src/modules/database/database.module.ts
import { PlatformPitrModule } from './platform-db-backup/pitr/platform-pitr.module'
// DatabaseDomainModule imports: add PlatformPitrModule (self-contained controller/store/
// config/command/docker ports/service; RuntimeDb/config provided locally).
```

```ts
// apps/api/tier/fleet/src/app.module.ts
import { DriftReconciliationModule } from './modules/fleet/services/drift-reconciliation/drift-reconciliation.module'
// FleetServiceModule imports: add DriftReconciliationModule.

// apps/api/tier/project/src/app.module.ts
import { ProjectTimeMachineModule } from './modules/config-history/project-time-machine.module'
// ProjectServiceModule imports: add ProjectTimeMachineModule (imports DatabaseModule,
// ProjectDomainModule, ActivityDomainModule; controller/store/restore port/service).
```

```ts
// apps/api/tier/runtime/src/contract-surface.spec.ts additions
import { platformPitrContract, releaseSafetyContract } from '@deployer/runtime-contracts'
// add keys releaseSafety: releaseSafetyContract, platformPitr: platformPitrContract
```

```ts
// apps/api/tier/fleet/src/contract-surface.spec.ts
import { driftReconciliationContract } from '@deployer/fleet-contracts'
// contract router: driftReconciliation: driftReconciliationContract

// apps/api/tier/fleet/src/authz-declarations.spec.ts
import { DriftReconciliationController } from './modules/fleet/services/drift-reconciliation/drift-reconciliation.controller'
// converted map: ['driftReconciliation', auditController(new DriftReconciliationController(), 'driftReconciliation')]
// declared-count expectation: ['driftReconciliation', 9]
```

```ts
// apps/api/tier/project/src/contract-surface.spec.ts
import { projectTimeMachineContract } from '@deployer/project-contracts'
// contract router: configHistory: projectTimeMachineContract

// apps/api/tier/project/src/authz-declarations.spec.ts
import { ProjectTimeMachineController } from './modules/config-history/controllers/project-time-machine.controller'
const configHistory = auditController(new ProjectTimeMachineController(), 'configHistory')
// audited map: ['configHistory', configHistory]
// declared-count expectation: ['configHistory', 7]
// deferred list additions:
'configHistory.capture', 'configHistory.list', 'configHistory.get',
'configHistory.diff', 'configHistory.previewRestore', 'configHistory.restore',
'configHistory.restorePoints',
```

### Runner / workflow pre-flip gate hook (not applied by I05; shared files hot with I01)

```ts
// Docker runner, after readiness health gate and before runCanaryRamp:
const gate = yield* ReleaseGateService
yield* gate.run({
    deploymentId: deployment.deploymentId,
    serviceId: deployment.serviceId,
    environment: deployment.environment ?? 'production',
    candidate: {
        containerName: primaryContainerName,
        network: deployment.networkMode,
        port: deployment.servicePort ?? undefined,
    },
    checks, // map service/deployment smoke checks to ReleaseGateCheckInput[]; [] persists not_configured and blocks
})
yield* gate.assertGatePassed(deployment.deploymentId)
const ramp = yield* this.runCanaryRamp({ /* existing */ })
```

```ts
// Swarm runner, before runCanaryRamp (candidate swarm service exists):
const gate = yield* ReleaseGateService
yield* gate.run({
    deploymentId: deployment.deploymentId,
    serviceId: deployment.serviceId,
    environment: deployment.environment ?? 'production',
    candidate: {
        swarmServiceName: candidateName,
        network: deployment.networkMode,
        port: deployment.servicePort ?? undefined,
    },
    checks,
})
yield* gate.assertGatePassed(deployment.deploymentId)
const ramp = yield* this.runCanaryRamp({ /* existing */ })
```

Add `ReleaseGateService` to Docker runner requirements / `SwarmRunnerServices`. Workflow
can also call `yield* gate.assertGatePassed(deployment.deploymentId)` before any
workflow-owned promotion/cutover.

### Traffic shadow consumption (shared ingress hot with I03)

```ts
// platform-routes-source: read persisted configured shadow descriptor for deployment
// org/service/environment, then emit optional `mirroring: shadow.descriptor` on route.
// lane-traefik-config / traefik-ingress-config: translate mirroring descriptor into
// Traefik service mirroring config (low-level builder `mirroring` already exists).
// TrafficShadowService.getDescriptor(...) validates/refreshes persisted descriptor state.
```

### BFF / dashboard notes (no BFF/dashboard files edited)

- BFF clients delegate to runtime/fleet/project contracts; once contract barrels above are
  mounted, new namespace keys are `runtimeContract.observability.sloRollback`,
  `runtimeContract.releaseSafety`, `runtimeContract.platformPitr`,
  `fleetServiceContract.driftReconciliation`, `projectServiceContract.configHistory`.
  BFF can bind/delegate these procedures and expose screen-shaped DTOs. Dashboard models
  should consume BFF contract shapes; no dashboard shell/nav edits by I05.

## Validation actually run

All from `/Users/mathis/.local/share/opencode/worktree/iwave`; no tsc/eslint/bun check/
turbo/install/root build; no commits.

```bash
cd apps/api/tier/runtime && bun --bun vitest run \
  src/modules/observability/slo-rollback \
  src/modules/deployment/services/release-gate \
  src/modules/deployment/services/traffic-shadow \
  src/modules/database/platform-db-backup/pitr
# 18 files, 106 tests passed

cd apps/api/tier/fleet && bun --bun vitest run \
  src/modules/fleet/services/drift-reconciliation
# 6 files, 40 tests passed (includes existing pure detector spec)

cd apps/api/tier/project && bun --bun vitest run \
  src/modules/config-history/domain/project-snapshot.spec.ts \
  src/modules/config-history/services/project-time-machine.service.spec.ts
# 2 files, 14 tests passed

cd packages/schema && bun --bun vitest run \
  src/global/runtime/slo-rollback-migration.spec.ts \
  src/global/runtime/release-gate-migration.spec.ts \
  src/global/fleet/drift-reconciliation-migration.spec.ts \
  src/global/project/project-snapshot-migration.spec.ts
# 4 files, 13 tests passed

bun fmt <touched files/dirs>  # workers formatted only owned TS touched files; SQL untouched
```

## Blockers / primary follow-ups

- Primary wiring applied: schema/ownership/service barrels, runtime/fleet/project
  contracts and routers, contract-surface/authz specs, runtime/fleet/project module
  registrations, and regenerated BFF OpenAPI/SDK/docs artifacts.
- Migration slots 0388–0392 all used; add schema barrel/ownership/service-barrel entries
  in the same integration commit so `table-ownership.spec.ts` and `service-barrels.spec.ts`
  pass.
- Smoke/shadow runner/workflow/ingress hooks touch shared deployment/runner/ingress files
  concurrently modified by I01/I03; apply after those settle. Without hooks, feature-owned
  services/controllers/contracts and persisted state exist and are tested, but the flip is
  not gated in the shared runner path.
- SLO executor relies on existing `DeploymentService.rollbackDeployment(..., 'operator')`
  path; no shared runtime edit needed.
- BFF/dashboard screens for these features remain for primary/BFF/UI integration (no
  dashboard files touched).
- `platform_pitr` scratch-volume cleanup/rollback scheduler and fleet preview-binding
  snapshot coverage are documented degraded paths, not blockers.

## Commit plan

Suggested focused commits (primary, after applying snippets and running gates):

1. `feat(schema): add I05 release-safety, drift, platform PITR and time-machine tables` — schema files, 5 migrations, migration specs, schema/ownership/service-barrel wiring.
2. `feat(contracts): add I05 SLO rollback, release gate, drift, platform PITR and time-machine contracts` — 5 contract files + contract/barrel/authz/contract-surface wiring.
3. `feat(runtime): add SLO burn-rate auto-rollback and smoke gate/shadowing` — runtime observability/deployment new files + module wiring.
4. `feat(runtime): add platform Postgres PITR restore planner, verification, cutover and ledger` — runtime database PITR new files + database module wiring.
5. `feat(fleet): add actual-state drift detection and auto-reconcile` — fleet drift new files + app module wiring.
6. `feat(project): add project-wide time machine snapshots and restore` — project config-history new files + app module wiring.
