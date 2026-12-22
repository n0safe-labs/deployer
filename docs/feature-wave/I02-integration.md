# I02 — Runtime data, secrets, capacity & retention: integration handoff

Bundle **I02** of the I-wave (`docs/feature-wave/I00-roadmap.md`): non-Docker managed database
lifecycle operator surface + scheduled reconcile worker; database connection delivery through the
runtime writer (already committed `77c48b924`); secret-write step-up enforcement + expired
platform-secret binding reaper/resolver filtering; fleet allocation/capacity/project-quota
admission guard in runtime deployment placement/resolution; scheduled OTLP trace retention prune
worker with lease (already committed `526a28124`).

Worktree `/Users/mathis/.local/share/opencode/worktree/iwave`, branch `iwave`, base `7e403e6b8`
(includes H-wave). No manager or worker committed or pushed. Primary owns shared wiring/artifacts.

## Slots, tables and migrations

I02 owns slots **0373–0377** (`20261216021400`–`20261216021800`, one minute per slot).

| Slot | Migration | Change |
| ---- | --------- | ------ |
| 0373 | `20261216021400_0373_runtime_app_step_up_write_action` | Drops and re-adds `runtime_app_step_up_proofs_action_check` widening the allowed action list to `secret.resolve`, `secret.bind`, `secret.reveal`, `secret.write`. No new table. |
| 0374 | unused / reserved | Non-Docker lifecycle operator surface + reconcile worker reuses `managed_database_runtime_operations` / `managed_database_runtime_resources` (migration 0331). No schema change. |
| 0375 | unused / reserved | Database connection delivery writer reuses `runtime_app_database_credential_leases`, `managed_databases`, `runtime_app_audit_events`. No schema change. |
| 0376 | unused / reserved | Fleet admission guard reads existing `cluster_server_allocations`, `cluster_nodes`, `node_drain_states`, `projects`, `services`, `deployments`, `platform_plans`. No schema change. |
| 0377 | unused / reserved | Trace retention worker reuses `otlp_trace_spans`, `otlp_trace_ingest_audits`, `control_plane_leases`. No schema change. |

Schema files touched: `packages/schema/src/global/runtime/runtime-app-platform-secret-bindings.ts`
(action check constraint only) plus the new migration and
`packages/schema/src/global/runtime/runtime-app-platform-secret-bindings-write-action-migration.spec.ts`.
No table-ownership, schema global/service barrel, or root barrel changes.

## Shared wiring snippets (primary applies)

### I02-3 — node-agent step-up scope gate + runtime SDK/protocol artifacts

`apps/api/tier/node-agent/src/modules/runtime/controllers/runtime-platform-secret-bindings.controller.ts`:

```ts
const requiredScope: RuntimeScope =
    parsed.data.action === 'secret.bind' ||
    parsed.data.action === 'secret.write'
        ? 'secrets.write'
        : PLATFORM_SECRET_BINDING_READ_SCOPE
```

`apps/api/tier/node-agent/src/modules/runtime/services/runtime-platform-secret-bindings.service.ts`:

```ts
const scope =
    parsed.data.action === 'secret.bind' ||
    parsed.data.action === 'secret.write'
        ? 'secrets.write'
        : 'secrets.read'
```

`packages/runtime-sdk/src/public-types.ts`:

```ts
export type RuntimeSecretWriteInput = {
    name: string
    value: string
    expectedVersion?: number
    stepUpProof?: string
}

export type RuntimeStepUpAction =
    'secret.resolve' | 'secret.bind' | 'secret.reveal' | 'secret.write'
```

Then regenerate primary-owned artifacts once: `protocol/openapi.json`,
`protocol/schema/runtimeStepUpProof.json`, `protocol/schema/runtimeStepUpIssueInput.json`
(plus any runtime-secret-write input schema), `packages/runtime-sdk/API.md`,
`docs/protocol/runtime-v1.md`, and the BFF OpenAPI snapshot/SDK/docs/literal allowlist.
No runtime-app contract barrel change is needed (`packages/contracts/runtime-app` already
re-exports the module files).

### I02-1 — non-Docker lifecycle

Already wired inside owned feature files: `database.module.ts` imports shared
`DatabaseModule` (for `ControlPlaneLeaderService`), registers
`ManagedDatabaseNonDockerController` and `ManagedDatabaseNonDockerReconcileWorker` via
`serviceLifecycle`; `packages/contracts/runtime/modules/database/index.ts` exports
`non-docker-lifecycle.ts` and mounts `nonDockerProvision`, `nonDockerUpdate`,
`nonDockerDelete`, `nonDockerReconcile`, `nonDockerStatus`, `nonDockerResources` on
`databaseContract`; BFF `DatabasesController`/`DatabasesService` forward all six.
No further shared edit required; primary only regenerates BFF/runtime OpenAPI/SDK/docs
artifacts for the new `/databases/{id}/non-docker/*` and `/databases/non-docker/resources`
procedures (`packages/contracts/bff/modules/databases/databases.ts` already spreads
`databaseContract`).

### I02-4 — optional hooks in I01-owned files (enforcement already live)

Production enforcement is already active in `deployment-credential-placement.resolver.ts`
(`createDeploymentCredentialPlacementResolver` supplies the RuntimeDb admission loader) and
`SwarmRuntimeRunner` (`enforceFleetAdmission` before scheduling). No shared edit is required
for correctness. Optional improvements if I01-owned files are free:

`apps/api/tier/runtime/src/modules/deployment/services/workload-token/workload-credential-lifecycle.gateway.ts`
(`resolveTargetNodeIds`) — preserve structured dependency errors instead of wrapping them:

```ts
if (
    error instanceof WorkloadCredentialTargetError ||
    error instanceof DeploymentFleetAdmissionDependencyError
) {
    throw error
}
```

`apps/api/tier/runtime/src/modules/deployment/services/deployment/deployment.service.ts`
(trigger-time fail-fast, after the existing `evaluateDeploymentQuota` block):

```ts
import {
    evaluateFleetProjectQuota,
} from '../workload-token/deployment-fleet-admission.rules'
import {
    fleetAdmissionErrorForRefusal,
} from '../workload-token/workload-credential-lifecycle.errors'

const fleetQuotaRefusal = evaluateFleetProjectQuota({
    settings: runtimeConfigurationSeed.projectSettings,
    plan: runtimeConfigurationSeed.plan?.entitlements ?? null,
    usage: {
        storageBytes: measuredStorageBytes,
        deploysThisMonth,
    },
    workload: {
        cpuMillicores: resolvedEffective.resources.cpuMillicores,
        memoryMb: resolvedEffective.resources.memoryMb,
        replicas: resolvedEffective.replicas.desired,
        services: 1,
    },
})
if (fleetQuotaRefusal !== null) {
    throw fleetAdmissionErrorForRefusal(fleetQuotaRefusal)
}
```

Note `deployment-execution-workflow.service.ts` already rethrows both
`WorkloadCredentialTargetError` and `WorkloadCredentialSyncError`; the new
`DeploymentFleetAdmissionError` / `DeploymentFleetAdmissionDependencyError` extend those bases
so the existing catch preserves them. No edit needed there.

### I02-2 / I02-5 — already committed (`77c48b924`, `526a28124`)

Audited: no shared wiring remains. `RuntimeAppDatabaseCredentialsServiceImpl.connectionDelivery`
calls `DatabaseConnectionDeliveryWriter`; `TraceRetentionWorker` is provided +
`serviceLifecycle`-registered in `trace-store.module.ts` and `TraceStoreModule` is already
imported by `apps/api/tier/runtime/src/app.module.ts`. No barrels/contracts touched by either
commit.

## Feature summaries

### I02-1 — Non-Docker managed database lifecycle operator surface + reconcile worker (new)

- Contracts: `packages/contracts/runtime/modules/database/non-docker-lifecycle.ts` (schemas,
  typed error definitions `MANAGED_DATABASE_RUNTIME_REFUSED`,
  `..._DEPENDENCY_MISSING` 424, `..._IDEMPOTENCY_CONFLICT` 409, `..._STORE_UNAVAILABLE` 503).
- Controller: `apps/api/tier/runtime/src/modules/database/controllers/managed-database-non-docker.controller.ts`
  — `POST /databases/{id}/non-docker/provision|update|reconcile`,
  `DELETE /databases/{id}/non-docker`, `GET /databases/{id}/non-docker/status`,
  `GET /databases/non-docker/resources`. Single access middleware `requireAuth()` +
  `accessDeferred`; tenant org from `currentOrganizationId()` (never payload), DB resolved via
  `ManagedDatabaseNonDockerSourcePort` inside tenant, `ProjectAccessService` role check
  (`owner`/`maintainer` manage; `owner`/`maintainer`/`deployer`/`member` read; unfiltered
  resource list operator-only). `idempotencyKey` accepted from body/query or `Idempotency-Key`
  header; persisted operation replay/conflict via existing ledger.
- Worker: `managed-database-non-docker.reconcile.worker.ts` — sleep-first loop,
  `ControlPlaneLeaderService` named lease `runtime/managed-database-non-docker-reconcile`,
  env config `MANAGED_DATABASE_NON_DOCKER_RECONCILE_ENABLED` (default true),
  `..._INTERVAL_MS` (default 300000), `..._BATCH_SIZE` (default 25, max 100); repository
  `listReconcileCandidates` selects bounded active/provisioning/failed resources with a prior
  operation, ordered least-recently-updated; deterministic bucket key
  `non-docker-reconcile:<floor(now/intervalMs)>` so replays within a window are idempotent;
  per-item refusals/errors recorded without aborting the batch.
- Persisted state: `managed_database_runtime_operations`, `managed_database_runtime_resources`
  (existing migration 0331); no new tables.
- Tests: `managed-database-non-docker.controller.spec.ts` (8, incl. cross-tenant negative),
  `managed-database-non-docker.reconcile.worker.spec.ts` (7), `non-docker-lifecycle-contract.spec.ts`
  (3), updated `managed-database-non-docker.service.spec.ts` (9, fake K8s/Nomad dependency
  refusals), BFF `databases.service.spec.ts` (12).

### I02-2 — Database connection delivery writer (committed `77c48b924`, audited)

- `RuntimeAppDatabaseCredentialsServiceImpl.connectionDelivery()` parses the sealed credential
  envelope, writes `.env`/`.dsn` (mode `0400`, dir `0700`, atomic tmp+rename, `.previous`
  rotation) through `DatabaseConnectionDeliveryWriter`, returns the password-free delivery plan,
  and audits `database.credential.connection_delivery` allowed/failed.
- Delivery route chain unchanged: runtime controller `GET /app/v1/runtime/databases/connection-delivery`
  (scope `database.read`) → node-agent proxy → contract registry; provider/controller already
  registered in `runtime-app.module.ts`.
- Typed refusals: no lease → 412 `database_credential_lease_required`; unparsable envelope →
  412 `database_credential_unavailable` + failed audit; missing mount/helper/writer failure →
  412 `connection_delivery_unavailable` with `dependency` + `manualPath`; missing config port →
  503 `connection_delivery_unavailable` (`dependency: database-connection-helper`).
- Tests: `runtime-app.database-credentials.service.spec.ts` (delivery plan/no-password/mount/
  helper/lease cases), `database-connection-delivery.writer.spec.ts` (4), controller spec.

### I02-3 — Secret-write step-up + expired platform binding reaper/resolver filtering (new)

- `secrets.write`: after `checkGrants`, if grant `stepUpRequired` is true, requires
  `stepUpProof` on `runtimeSecretWriteInputSchema`, verifies via optional
  `RuntimeStepUpProofVerifierPort` with action `secret.write`, resourceRef
  `app-secret:<name>`; no verifier call when not required. Failure → 412 `step_up_required`,
  details `{ dependency: 'workload-step-up', manualPath: 'Issue a workload step-up proof for the
  secret.write action and retry' }` (+ `verifier: unavailable` / `verifierReason`).
- Step-up actions widened to include `secret.write` in contract enum, schema table check
  constraint + migration 0373, `stepUpScopeForAction` (`secret.bind|secret.write → secrets.write`),
  runtime controller issue gate, `RuntimeStepUpProofAction` port union.
- Reaper: `runtime-app.platform-secret-bindings.reaper.worker.ts` — sleep-first loop,
  `ControlPlaneLeaderService` lease `runtime/platform-secret-binding-reaper`, env config
  `RUNTIME_APP_PLATFORM_SECRET_BINDING_REAPER_ENABLED` (default true), `..._INTERVAL_MS`
  (default 60000), `..._BATCH_LIMIT` (default 100, max 1000). Repository
  `expireExpiredBindings({ now, limit })` updates only `status='active' AND expires_at IS NOT
  NULL AND expires_at <= now` rows to `status='expired'`, returning rows; worker records
  `secret_binding.expire` audits and logs; registered via `serviceLifecycle` in
  `runtime-app.platform-secret-bindings.providers.ts` (spread into `runtime-app.module.ts`, no
  module edit). `expireExpiredBindings` is optional on the repository shape so existing test
  fakes remain assignable; live repository implements it.
- Resolver: `findBindingByKey(claims, key, now)` filters out stored-active rows with
  `expiresAt <= now` (keeps revoked/stored-expired rows for fail-closed 412s); explicit
  `bindingId` expiry still returns 412 `binding_expired`; only expired-active row by ref → 404
  `binding_not_found`. Tenant scope conditions preserved. BFF admin
  `findActiveDuplicate` now excludes expired active rows (`now` passed from service) so expired
  rows no longer block replacement.
- Tests: runtime `runtime-app.secret-write.spec.ts`, `runtime-app.step-up.spec.ts`,
  `runtime-app.platform-secret-bindings.spec.ts`, `...controller.spec.ts`,
  `...reaper.worker.spec.ts`, `...repository.spec.ts`; contracts 2 specs; schema 2 specs
  (incl. new migration spec); BFF 2 specs.

### I02-4 — Fleet allocation/capacity/project-quota admission guard (new)

- Pure rules `deployment-fleet-admission.rules.ts`: enabled `cluster_server_allocations` are
  the node capacity ledger (if any allocation row exists cluster-wide, each candidate node
  needs an enabled allocation for that exact node); ceiling = `min(allocation, node
  maxCpuMillicores/maxMemoryMb)`; missing ceiling → `node_capacity_unknown` dependency refusal;
  existing reservations summed; request multiplies per-replica CPU/memory by replicas;
  `maxServices` checked against reserved services + requested; paused/draining/cordoned
  (`node_drain_states` / node status / availability / healthy) refuse; project quota via
  `projectQuotaFromSettings` + `evaluateDeploymentQuota` + `maxServicesPerProject` against
  other project services.
- Typed refusal codes: `allocation_disabled`, `allocation_exceeded` (resource
  `cpu|memory|services`, requested/limit/available/nodeId/allocationId),
  `node_capacity_unknown`, `node_cordoned`, `node_draining`, `quota_exceeded`,
  `admission_dependency_missing`. Errors `DeploymentFleetAdmissionError` (validation/permanent)
  and `DeploymentFleetAdmissionDependencyError` (dependency_missing/transient) extend existing
  workload credential error bases so workflow rethrow/queue classification preserve them.
- Loader `deployment-fleet-admission.loader.ts` reads RuntimeDb (`cluster_nodes`,
  `cluster_server_allocations`, `node_drain_states`, project settings/plan/usage/services)
  with tenant org guard; production reservations are empty until runtime bindings carry
  quantities (pure evaluator accepts supplied reservations).
- Wiring: `createDeploymentCredentialPlacementResolver` supplies admission snapshot
  (`loadAdmission`) and enforces quota/allocation for constrained and unconstrained
  placements; `SwarmRuntimeRunner` enforces admission before building the Swarm service spec
  (constraints matched via shared `placementClusterNodeMatchesConstraints`). Existing
  `WorkloadCredentialTargetError` zero-match/malformed behavior preserved.
- Tests: `deployment-fleet-admission.rules.spec.ts`, updated
  `deployment-credential-placement.resolver.spec.ts`, updated
  `swarm-runtime-runner.service.spec.ts` (84 passed total across 3 files), plus regression
  checks on workflow/gateway specs.

### I02-5 — OTLP trace retention prune worker (committed `526a28124`, audited)

- `TraceRetentionWorker` (Effect sleep-first loop, `ControlPlaneLeaderService` lease
  `runtime/otlp-trace-retention`, env `OTLP_TRACE_RETENTION_ENABLED` default enabled,
  `..._INTERVAL_MS` default 6h, `..._DAYS` default 30) calls
  `TraceStoreService.pruneExpired(now, days)` → repository bounded single batch
  (`MAX_TRACE_PRUNE_BATCH = 5000`) deletes `otlp_trace_spans` by `started_at < cutoff` and
  `otlp_trace_ingest_audits` by `received_at < cutoff` in one transaction; typed
  `TraceStoreError` `trace_store_unavailable` (503) on store failure; worker catches failures
  and logs, never crashes loop; returns `{ ran, skipped, reason, result, error }`.
- Registered in `trace-store.module.ts` (`useClass` + `serviceLifecycle`); module already in
  `app.module.ts`. Lease evidence in `control_plane_leases`. Metrics counters are NOT emitted
  (documented follow-up; signals are tick result, logs, lease row).
- Tests: `trace-store.retention.worker.spec.ts` (6), `trace-store.service.spec.ts` prune test.

## Typed refusals and degraded paths

- Non-Docker lifecycle: persisted `refused` operation/resource outcomes are surfaced as 424
  `MANAGED_DATABASE_RUNTIME_DEPENDENCY_MISSING` when refusalCode is
  `managed_db_runtime_unavailable` (with `dependency`/`manualPath`), otherwise 400
  `MANAGED_DATABASE_RUNTIME_REFUSED`; idempotency conflict 409; store unavailable 503; missing
  K8s (`KUBERNETES_API_URL`/`KUBERNETES_TOKEN`/storage class/cluster) or Nomad
  (`NOMAD_ADDR`/`NOMAD_TOKEN`/host volume) deps name the dependency and manual path. Reconcile
  is observe-based for `reconcile`/`status` operations (apply happens via provision/update);
  worker retries/replays deterministically per bucket.
- Connection delivery: missing mount → 412 `connection_delivery_unavailable` dependency
  `database-credential-mount`; missing helper config → 503 dependency
  `database-connection-helper`; unparsable envelope → 412 `database_credential_unavailable`
  dependency `managed-database`; missing/expired lease → 412
  `database_credential_lease_required`. `writer.remove()` has no production caller yet
  (follow-up).
- Secrets: write with `stepUpRequired` grant without valid `secret.write` proof → 412
  `step_up_required` dependency `workload-step-up`; verifier absent → details
  `{ verifier: 'unavailable' }`; resolve expired/revoked binding → 412 `binding_expired`/
  `binding_revoked`; by-key resolver ignores expired active rows and returns 404
  `binding_not_found` if none valid. Reaper is lease-guarded; disabled skips; repository
  without `expireExpiredBindings` logs `reaper_unavailable` instead of fabricating success.
  Node-agent scope gate for `secret.write` is pending primary snippet; until applied,
  node-agent issues `secret.write` proofs under `secrets.read` scope (runtime still enforces).
- Fleet admission: zero allocation rows cluster-wide → legacy placement behavior; once any
  allocation row exists, nodes need an enabled allocation; missing node ceiling → typed
  `node_capacity_unknown` dependency refusal (`node.maxCpuMillicores`/`maxMemoryMb`); paused/
  draining/revoked/unhealthy nodes → `node_cordoned`/`node_draining`; over-capacity →
  `allocation_exceeded`; project quota → `quota_exceeded`; admission store read failure →
  `admission_dependency_missing` (transient). Explicit target IDs bypass credential placement
  resolver but Swarm runner admission still runs; trigger-time fail-fast hook in
  `deployment.service.ts` is optional pending primary/I01.
- Trace retention: disabled skips without lease/store; lease held → `lease_held`; store
  failure → `trace_store_unavailable`; single bounded batch per tick (no drain loop); no
  metrics emitted.

## Validation actually run

- Manager (runtime workspace, final tree):
  `cd apps/api/tier/runtime && bun --bun vitest run src/modules/database/non-docker-lifecycle-contract.spec.ts src/modules/database/controllers/managed-database-non-docker.controller.spec.ts src/modules/database/services/managed-database-non-docker/managed-database-non-docker.reconcile.worker.spec.ts src/modules/runtime-app/runtime-app.platform-secret-bindings.reaper.worker.spec.ts src/modules/runtime-app/runtime-app.platform-secret-bindings.repository.spec.ts src/modules/runtime-app/runtime-app.secret-write.spec.ts src/modules/deployment/services/workload-token/deployment-fleet-admission.rules.spec.ts src/modules/deployment/services/workload-token/deployment-credential-placement.resolver.spec.ts src/modules/runners/swarm/swarm-runtime-runner.service.spec.ts`
  → **9 files, 125 passed**.
- I02-1 worker: runtime `non-docker-lifecycle-contract.spec.ts` 3 passed,
  `managed-database-non-docker.controller.spec.ts` 8 passed,
  `managed-database-non-docker.service.spec.ts` 9 passed,
  `managed-database-non-docker.reconcile.worker.spec.ts` 7 passed,
  `lifecycle-contract.spec.ts` 2 passed; BFF `databases.service.spec.ts` 12 passed.
- I02-3 worker: runtime 6 specs 50 passed + `runtime-app.sidecars.env.spec.ts` 8 passed;
  contracts 2 specs 11 passed; schema 2 specs 12 passed; BFF 2 specs 11 passed.
- I02-4 worker: `deployment-fleet-admission.rules.spec.ts` +
  `deployment-credential-placement.resolver.spec.ts` + `swarm-runtime-runner.service.spec.ts`
  → 84 passed; `deployment-execution-workflow.service.spec.ts` 62 passed;
  `workload-credential-lifecycle.gateway.spec.ts` + `workload-credential-lifecycle.service.spec.ts`
  26 passed.
- Formatting: `bun fmt <touched files>` run per worker; migration SQL has no Bun formatter
  parser (left as written).
- Not run (per wave constraints): root `tsc`, root builds, turbo, `bun install`, repo-wide
  lint/type-check/test gates. I02-2 and I02-5 were audited read-only from their commits/tests
  and not re-executed by this manager (already committed and tested by primary).

## Blockers / primary follow-ups

1. Apply shared snippets above for I02-3: node-agent controller + service scope gate,
   `packages/runtime-sdk/src/public-types.ts` (`stepUpProof`, `secret.write`), then regenerate
   protocol/OpenAPI/SDK/docs snapshots.
2. Regenerate BFF/runtime OpenAPI snapshot/SDK/docs/literal allowlist for the new non-Docker
   database procedures.
3. Optional I02-4 hooks in I01-owned files (gateway structured dependency preservation,
   trigger-time quota fail-fast) — enforcement already live in placement resolver and Swarm
   runner; workflow rethrow already compatible.
4. Follow-ups not blocking: trace retention metrics counters absent; delivery writer
   `remove()` unwired; runtime admission loader `reservations` stays empty until runtime
   bindings carry resource quantities; `findBindingByKey` keeps revoked/stored-expired rows
   for explicit fail-closed errors.

## Commit plan

1. `feat(i02): expose non-docker managed database lifecycle and reconcile worker`
   — `packages/contracts/runtime/modules/database/{non-docker-lifecycle.ts,index.ts}`,
   `apps/api/tier/runtime/src/modules/database/{database.module.ts,controllers/managed-database-non-docker.controller*.ts,non-docker-lifecycle-contract.spec.ts,services/managed-database-non-docker/*}`,
   `apps/api/tier/bff/src/modules/databases/{controllers/databases.controller.ts,services/databases.service*.ts}`.
2. `feat(i02): enforce secret-write step-up and reap expired platform bindings`
   — `packages/contracts/runtime-app/modules/{secrets/index.ts,secrets-h03.spec.ts,platform-secret-bindings/index.ts,platform-secret-bindings/index.spec.ts}`,
   `packages/schema/src/global/runtime/runtime-app-platform-secret-bindings*.ts`,
   `packages/schema/migrations/global/20261216021400_0373_runtime_app_step_up_write_action/`,
   `apps/api/tier/runtime/src/modules/runtime-app/runtime-app.{secret-write.*,step-up.*,platform-secret-bindings.*}`,
   `apps/api/tier/bff/src/modules/runtime-app/{repositories/runtime-app-platform-secret-bindings.repository*.ts,services/runtime-app-platform-secret-bindings.service.ts}`.
3. `feat(i02): guard runtime placement with fleet allocation capacity admission`
   — `apps/api/tier/runtime/src/modules/deployment/services/workload-token/{deployment-fleet-admission.*,deployment-credential-placement.resolver*.ts,workload-credential-lifecycle.errors.ts}`,
   `apps/api/tier/runtime/src/modules/runners/swarm/{swarm-runner.helpers.ts,swarm-runtime-runner.service*.ts}`.
4. `docs(i-wave): add I02 integration handoff`
   — `docs/feature-wave/I02-integration.md`.
