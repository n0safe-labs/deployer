# I01 — Runtime app-door, workloads & networking: integration handoff

Bundle **I01** of the I-wave (`docs/feature-wave/I00-roadmap.md`): K8s/Nomad runtime-door
provisioning wired into deployment/reconcile/delete + default runtime transport enablement;
supervised child workload gates (real cosign enforce, default-deny egress apply/readback,
action-bound approvals for process create/exec); runtime-app hostname routing + public
child/sidecar port exposure via ingress/Traefik; runtime-app sidecar secret env resolution
through platform-secret bindings + workload scope/step-up; node-agent admin job executor +
remote node-targeted runtime-app jobs transport with lease/heartbeat/result/idempotency.

Worktree `/Users/mathis/.local/share/opencode/worktree/iwave`, branch `iwave`, base
`7e403e6b8` (includes H-wave). No manager or worker committed or pushed. Primary owns
shared wiring/artifacts/regeneration.

## Status

**Done** for all five features in tree with real persisted/effectful implementations and
targeted specs. Shared wiring that primary must apply: `packages/contracts/node-agent/node/index.ts`
export, I04 approval-policy entries + workload-principal approval support, node-agent
sidecar start proof propagation, protocol/SDK/OpenAPI regeneration, and the infra/CLI/
orchestrator default-on snippets below. `runtime-app.module.ts` and
`deployment.module.ts` wiring was applied by the manager in-tree (owned module files).

## Slots, tables and migrations

I01 owns slots **0368–0372** (`20261216020900`–`20261216021300`, one minute per slot).

| Slot | Migration | Change |
| ---- | --------- | ------ |
| 0368 | unused / reserved | Runtime-door provisioning wiring reuses H02 tables (`deployment_runtime_resources`, `deployment_runtime_operations`, `runtime_door_provisionings`). No new global schema. |
| 0369 | unused / reserved | Process capability gates/approvals reuse existing runtime policy/audit tables and identity approval ledger. No new global schema. |
| 0370 | unused / reserved | Hostname routing/port exposure reuses `runtime_app_hostnames`, `runtime_app_port_publications` and existing Traefik/ingress tables. No new global schema. |
| 0371 | unused / reserved | Sidecar secret env resolution reuses existing `runtime_app_platform_secret_bindings`, `runtime_app_secret_grants`/leases, `runtime_app_step_up_proofs` and sidecar tables. No new global schema. |
| 0372 | unused / reserved | Node-agent admin job executor/remote jobs transport uses a node-local SQLite store (`runtime-admin-jobs.sqlite` under `NODE_AGENT_DATA_DIR`), not the global Postgres schema. No new global schema. |

No migrations were added. No ownership table/barrel changes needed for global schema.

## Shared wiring snippets (primary applies)

### 1. `runtime-app.module.ts` (already applied by I01 manager)

Added `TraefikCoreModule` import (feature 3 Traefik adapters) and the feature 2 capability
ports:

```ts
import { TraefikCoreModule } from '@deployer/shared/core/modules/traefik/traefik.module'
import { ServiceClient, type ServiceClientShape } from '@deployer/shared/server'
import { RuntimeAppProcessApprovalPort } from './runtime-app.process-approval.port'
import { RuntimeAppCosignEnforcePort } from './runtime-app.process-cosign.port'
import { RuntimeAppEgressDefaultDenyPort } from './runtime-app.process-egress.port'

// imports: [..., DeploymentDomainModule, TraefikCoreModule, ObservabilityModule, EnvModule]
// providers alongside ProcessEnginePort / RuntimeAppProcessesService:
{ provide: RuntimeAppCosignEnforcePort, useFactory: () => new RuntimeAppCosignEnforcePort.live() },
{ provide: RuntimeAppEgressDefaultDenyPort, useFactory: () => new RuntimeAppEgressDefaultDenyPort.live() },
{
    provide: RuntimeAppProcessApprovalPort,
    useFactory: (services: ServiceClientShape, secrets: PlatformSecretShape) =>
        new RuntimeAppProcessApprovalPort.live(services, secrets),
    inject: [ServiceClient, PlatformSecret],
},
```

Feature 4 resolver needs no new module entry: `RuntimeAppPlatformSecretBindingsService`,
repository, `RuntimeAppStepUpService` come from the existing
`RUNTIME_APP_PLATFORM_SECRET_BINDINGS_PROVIDERS` spread and `PlatformSecret` from the
global `NodeStateModule`; `RUNTIME_APP_SIDECARS_PROVIDERS` keeps
`useClass: RuntimeAppSidecarEnvResolver.live`. Feature 3 `RuntimeAppHostnameRoutePort.live`
/ `RuntimeAppPortExposurePort.live` resolve `TraefikRepository` + `TraefikConfigRefresher`
from `TraefikCoreModule` and `DatabasePort` from the existing `DatabaseModule` import.
`deployment.module.ts` runtime-door provisioning providers + `RuntimeDatabaseModule`
import were applied in feature 1's owned file.

### 2. Node-agent contract export (not edited; required for declaration emit/types)

`packages/contracts/node-agent/node/index.ts` append:

```ts
export * from './runtime-job'
```

The admin-only `runtimeAdminJob.exec`/`heartbeat` group is intentionally **not** added to
`meshNodeContract` / `nodeAgentContract` and **not** added to `SERVICE_DOOR_PROCEDURES`
(same pattern as `runtimeAudit`): the controller registers `door: 'node'`, group
`runtimeAdminJob`, so only the admin socket serves it.

### 3. I04 action-bound approval policies (identity owned by I04; NOT edited)

Add to `APPROVAL_ACTION_POLICIES` in
`apps/api/tier/identity/src/modules/approval/approval.policy.ts`:

```ts
    'processes.create': {
        actionType: 'processes.create',
        permission: 'container:write',
        requiredApprovals: 1,
        ttlSec: 3_600,
        allowCapableBypass: false,
    },
    'processes.exec': {
        actionType: 'processes.exec',
        permission: 'container:exec',
        requiredApprovals: 1,
        ttlSec: 3_600,
        allowCapableBypass: false,
    },
```

Runtime calls identity peer guard `approval.requireAction` (`POST /require-action`) with a
system-actor claim (`subject: claims.sub`, `aud: identity`), `requesterId: claims.sub`,
`actionType: processes.create|processes.exec`, `actionId` = process name (create) or
processId (exec), and a canonical SHA-256 `resourceHash` over the workload/tenant scope +
image/command/env/ttl (create) or processId/command digest/timeout/maxOutputBytes (exec).
**Blocked coordination item:** identity `requestAction`/`requireAction` currently require
a human `CurrentActor` and consume approvals keyed by `requesterId`; workload assertions
have `sub` = workload id, not a user. I04 must provide workload-principal approval
filing/consumption (or map requester) for end-to-end operator approval; until then live
calls fail closed (`approval_policy_missing` or `approval_required`), and solo-install
bypass stays inside identity policy. Runtime never bypasses identity.

### 4. Node-agent sidecar start proof propagation (out of I01 owned files)

Feature 4 added additive `envRefProofs` to sidecar create/start contracts
(`packages/contracts/runtime-app/modules/sidecars/index.ts`) and runtime-app controller
reads the optional start body. Node-agent proxy still drops the body on start; primary
apply:

- `apps/api/tier/node-agent/src/modules/runtime/controllers/runtime-h04.controller.ts`
  `sidecarsStart()` must read optional `input.body` and pass it to
  `gateway.startSidecar(workload, sidecarId, body)`.
- `apps/api/tier/node-agent/src/modules/runtime/services/runtime-domain-gateway.service.ts`
  `RuntimeDomainGatewayShape.startSidecar` + impl accept optional `{ envRefProofs? }` body
  and include it in the `POST /app/v1/runtime/sidecars/{sidecarId}/start` `requestJson`
  body (and idempotency body hash if wrapped).
- Regenerate runtime protocol/OpenAPI/schema/vectors, runtime SDK types/fake-agent/client
  (hand-written `sidecars.start` needs optional proof-body support), and BFF snapshot/SDK/
  docs for the additive sidecar contract fields.

### 5. Default runtime transport enablement snippets (infra/CLI/orchestrator NOT edited)

CLI install (`apps/cli/src/local/install/install-runtime.ts`): default-on unless explicitly
opted out (`const enabled = input.runtime !== false`), expose `--no-runtime` in
`apps/cli/src/commands/setup/install.command.ts` (`runtime: z.boolean().default(true)`),
update `install-runtime.spec.ts` default assertion. Default env block emitted by
`installRuntimeEnv`:

```env
NODE_AGENT_RUNTIME_ENABLED=true
NODE_AGENT_RUNTIME_SOCKET=/run/deployer-runtime/runtime.sock
NODE_AGENT_RUNTIME_VOLUME=deployer-node-runtime
NODE_AGENT_RUNTIME_TOKEN_PATH=/run/deployer-runtime-token/token
NODE_AGENT_SOCKET_UID=1001
NODE_AGENT_SOCKET_GID=1001
```

Helm `infra/kubernetes/helm/deployer-runtime/values.yaml`:

```yaml
runtime:
    enabled: true
    socketPath: /run/deployer-runtime/runtime.sock
    tokenPath: /run/deployer-runtime-token/token
    volumeName: deployer-node-runtime
    hostPath: /var/lib/deployer/node-agent/runtime
    socketMode: '0660'
    tokenMode: '0400'
    uid: 1001
    gid: 1001
```

(`daemonSet.enabled`, `networkPolicy.enabled`, `podDisruptionBudget.enabled` already true;
configmap already emits `NODE_AGENT_RUNTIME_*` + `KUBERNETES_RUNTIME_DOOR_HOST_PATH`.)

Compose `infra/docker/compose/common/node-agent/docker-compose.config.yml` and
`common/api/docker-compose.config.services.yml` (`svc-runtime`) defaults:

```yaml
NODE_AGENT_RUNTIME_ENABLED: ${NODE_AGENT_RUNTIME_ENABLED:-true}
NODE_AGENT_RUNTIME_SOCKET: ${NODE_AGENT_RUNTIME_SOCKET:-/run/deployer-runtime/runtime.sock}
NODE_AGENT_RUNTIME_VOLUME: ${NODE_AGENT_RUNTIME_VOLUME:-deployer-node-runtime}
NODE_AGENT_RUNTIME_TOKEN_PATH: ${NODE_AGENT_RUNTIME_TOKEN_PATH:-/run/deployer-runtime-token/token}
NODE_AGENT_SOCKET_UID: ${NODE_AGENT_SOCKET_UID:-1001}
NODE_AGENT_SOCKET_GID: ${NODE_AGENT_SOCKET_GID:-1001}
KUBERNETES_RUNTIME_DOOR_HOST_PATH: ${KUBERNETES_RUNTIME_DOOR_HOST_PATH:-/var/lib/deployer/node-agent/runtime}
NOMAD_RUNTIME_HOST_VOLUME: ${NOMAD_RUNTIME_HOST_VOLUME:-deployer-runtime}
```

Same block for `infra/docker/compose/docker-compose.prod.yml` orchestrator env. Runtime and
node-agent already mount `deployer-node-runtime:/run/deployer-runtime`; explicit `false`
remains opt-out.

Orchestrator default-on snippets:
`apps/api/tier/orchestrator/.../services-tier-provisioner.service.ts`
`tierRuntimeDoorProvisioning`:

```ts
const raw = env.NODE_AGENT_RUNTIME_ENABLED?.trim().toLowerCase()
const enabled = raw === undefined || raw === '' || raw === 'true' || raw === '1'
if (!enabled) return { enabled: false }
```

Match defaults in `upgrade-coordinator.service.ts` / `node-agent-launcher.service.ts`
`nodeAgentRuntimeOptions()` (`raw === '' || raw === 'true' || raw === '1'`). Also note
`tier-provisioner.appMounts` currently does not mount `NODE_AGENT_RUNTIME_VOLUME` for
`svc-runtime` even when enabled (follow-up in orchestrator).

## Feature summaries

### 1. K8s/Nomad runtime-door provisioning wired into deployment/reconcile/delete

- `deployment/services/runtime-door-provisioning/deployment-runtime-door.lifecycle.ts`
  bridges deployment lifecycle to `RuntimeDoorProvisioningService` in **policy-only mode**
  (`includeWorkload: false`) for `kubernetes`/`nomad`: runner keeps owning
  Deployment/Service/Job (no duplicate workload); lifecycle runs
  `provisionRuntimeDoor` → `applyDeployment` → `reconcileDeployment` →
  `reconcileRuntimeDoor` before runner rollout with stable keys
  `deployment-runtime-door:<deploymentId>:apply|reconcile`; K8s NetworkPolicy/PDB selectors
  use runner pod selector labels; runtime-door provision/reconcile only when
  `NODE_AGENT_RUNTIME_ENABLED` resolves true; apply/reconcile failures throw `RuntimeInvalid`
  and fail deployment before runner starts; restore mode skips provisioning. Nomad
  host-volume refusal (`nomad_host_volume_unavailable`, dependency
  `NOMAD_RUNTIME_HOST_VOLUME`) persists/logs as designed; Nomad policy phase records
  delegated no-op ledger op (no job submit). Docker/Swarm/Compose/buildpack/static runners
  make zero runtime-door calls.
- `deployment.service.ts` `deleteDeployment` resolves provider/placement from persisted
  release manifest, calls `deleteDeployment` for tracked resources before deleting row,
  tolerates absent resources, throws typed refusal without dropping row on failure.
- `runtime-door-provisioning.service.ts`/`runtime-door.rules.ts` extended additively with
  `includeWorkload` and `selectorLabels`; existing H02 behavior/defaults preserved.
  `deployment.module.ts` provides repository/adapters/service and imports
  `RuntimeDatabaseModule`.
- Typed refusals: `dependency_missing` (`kubernetes-cluster-id`, `kubernetes-namespace`,
  `kubernetes-runtime-door-host-path`, `NOMAD_ADDR`/`NOMAD_TOKEN`, `kubernetes-cluster-registry`),
  `namespace_not_allowed`, `ownership_conflict`, `egress_policy_invalid`, `pdb_invalid`,
  `idempotency_conflict`, `revision_conflict`, `mapping_scope_mismatch`,
  `tenant_scope_mismatch`, `invalid_principal`, `no_runtime_door_resources`,
  `nomad_host_volume_unavailable`; manual kubectl/nomad/host-path paths.

### 2. Supervised child workload gates (real capability checks + approvals)

- `runtime-app.process-cosign.port.ts`: `RuntimeAppCosignEnforcePort` live probes real
  `cosign version` (injectable command runner, 5s timeout); missing/failing binary →
  typed `cosign_enforce_unavailable` (dependency `cosign-enforce`, manual path).
- `runtime-app.process-egress.port.ts`: `RuntimeAppEgressDefaultDenyPort` live asks local
  node agent (`NODE_AGENT_SOCKET` via `agentLink`) to `node.egress.apply` then
  `node.egress.status` for a mode `none` deny-all chain derived from claims; requires
  readback `state === 'enforced'` and exact chain/mode/service match; missing socket,
  pending/failed/refused/mismatch/timeout fail closed `egress_default_deny_unavailable`
  (dependency `egress-default-deny`, manual path naming `NODE_AGENT_SOCKET`).
- `runtime-app.process-approval.port.ts`: `RuntimeAppProcessApprovalPort` live signs
  system-actor claim and calls identity `approval.requireAction` (`POST /require-action`)
  via `ServiceClient.systemActorClientFor` + `PlatformSecret`; local wire contract matches
  identity contract; maps refusals to `approval_required`, `approval_policy_missing`,
  `approval_expired`, `approval_already_consumed`, `approval_denied` (dependency
  `approval-workflow`); missing secret/unreachable identity fails closed. Exports
  `processCreateResourceHash` / `processExecResourceHash`.
- `runtime-app.processes.service.ts`: `createProcess` always requires action-bound
  approval `processes.create` (permission `container:write`, actionId process name);
  `execProcess` always requires `processes.exec` (permission `container:exec`, actionId
  processId); removed unconditional `exec_approval_required` refusal; approval refusal
  writes no process row/container and records denied audit; error details include
  actionType/actionId/resourceHash for requester filing. Process gates use capability ports;
  env booleans `RUNTIME_APP_COSIGN_ENFORCE_AVAILABLE`/`RUNTIME_APP_EGRESS_DEFAULT_DENY_AVAILABLE`
  no longer gate processes (legacy fields kept for sidecars compatibility; dead
  `RUNTIME_APP_APPROVAL_WORKFLOW_AVAILABLE` read removed, field optional).
- Sidecars still use legacy config booleans via `evaluateProcessHardening` (unchanged);
  follow-up to switch sidecars to capability ports if desired.

### 3. Runtime-app hostname routing + public child/sidecar port exposure (Traefik)

- `runtime-app.network.hostname-port.ts` + `runtime-app.network.traefik.ts`:
  `RuntimeAppHostnameRoutePort.live` uses existing shared `TraefikRepository` +
  `TraefikConfigRefresher`: apply finds active `traefik_service_configs` for
  `claims.serviceId`, requires active target, creates/updates `Host(\`host\`)` (+
  `PathPrefix`) domain route (entrypoint `web` http / `websecure` https, priorities),
  refreshes; returns provider `traefik`, ref `<configId>:<routeId>`. Remove only accepts
  provider `traefik`, validates config belongs to service and route matches host/path,
  deactivates route (idempotent if absent/inactive), refreshes. Missing/inactive config,
  no active target, bad refs, scope/host/provider mismatch, store failures → typed
  `hostname_routing_unavailable` refusal (dependency `project-domain-manager` or
  `fleet-ingress`, manual path). Existing project-domain/fleet-ingress routes are never
  mutated; remove of such a route refuses typed with manual path.
- `runtime-app.ports.exposure.ts` + `runtime-app.ports.traefik.ts`:
  `RuntimeAppPortExposurePort.live` uses `TraefikRepository` + refresher: validates
  publication scope equals claims, TCP only (UDP typed refusal), requires existing active
  service config for `claims.serviceId`, builds target `http://<nodeId>:<targetPort>`
  (validated node/port), creates/reactivates service target and host route
  `runtime-port-<publicationId>` (`Host(publicHost)`, priority 200, entrypoint from
  scheme), refreshes; returns provider `traefik`, routeId, routeName. Revoke validates
  scope/provider/route id/host, deactivates route and matching targets, idempotent when
  absent. Missing config/unsupported protocol/invalid host or target/scope mismatch/
  wrong provider or route id/store failure → typed `ingress_provider_unavailable`
  refusal. `runtime-app.ports.service.ts` accepts Promise or Effect exposure adapters
  and maps failures/refusals as before.
- Requirements include `TraefikRepository | TraefikConfigRefresher | DatabasePort`;
  `runtime-app.module.ts` imports `TraefikCoreModule` (manager applied).

### 4. Sidecar secret env resolution via platform-secret bindings + scope/step-up

- Contract `packages/contracts/runtime-app/modules/sidecars/index.ts`: additive
  `envRefProofs` map (`Record<envName, proof>`, max 32) on `runtimeSidecarCreateInputSchema`,
  optional start body `{ envRefProofs? }` on `runtimeSidecarStartContract` and
  `domainAppSidecarsStartContract` (`runtimeSidecarStartBodySchema`). Persisted spec schema
  unchanged (no proofs/values).
- `runtime-app.sidecars.env.ts`: `RuntimeAppSidecarEnvResolver.resolve(claims, refs, proofs?)`
  is Effect-based, requires `RuntimeAppPlatformSecretBindingsService` + repository +
  `RuntimeAppStepUpService` + `PlatformSecret`; validates every ref has a proof before
  resolving, calls existing binding resolver per ref (UUID secretRef → `bindingId`, else
  `ref`), atomic failure (no partial env), maps binding/step-up errors to safe
  `secret_binding_unavailable` refusal (dependency from error details or `platform-secrets`,
  unavailable/5xx/step_up_unavailable → 503), never includes values/proofs/sealed refs.
- `runtime-app.sidecars.service.ts`/controller: create passes `body.envRefProofs`; start
  parses optional `{ envRefProofs? }` body and passes fresh proofs; resolved env only in
  memory for `buildHardenedProcessSpec`; `row.spec`, responses, audit, events never contain
  resolved values or proofs; binding scope/grant/step-up enforced by existing resolver
  (no edits to `runtime-app.platform-secret-bindings.*` or `secret-write.service.ts`,
  which I02 owns).

### 5. Node-agent admin job executor + remote node-targeted jobs transport

- Contract `packages/contracts/node-agent/node/runtime-job.ts`: admin-only
  `runtimeAdminJob.exec` / `runtimeAdminJob.heartbeat` schemas/contracts (structured task
  payload: digest-pinned image, command, env, timeout, maxOutputBytes, networkMode,
  ownershipLabels, hardening uid/gid/pids/memory/cpu; discriminated `ok` result/refusal
  with `retryable`; heartbeat lease result).
- Node-agent:
  - `local/runtime-admin-job-store/runtime-admin-job-store.ts`: node-local SQLite
    (`runtime-admin-jobs.sqlite`) with job_id/idempotency_key/request_hash/lease owner/
    attempt/status/lease expiry/heartbeat/result; replay completed result on same
    key+hash, conflict on mismatched key/hash, lease-held refusal while unexpired by
    another owner/attempt, expired-lease takeover, failed row allows rerun, heartbeat/
    complete/fail guarded by owner+attempt+unexpired lease.
  - `modules/runtime/services/runtime-admin-job.service.ts` + rules: validates nodeId vs
    `NodeIdentity`; builds/validates hardened Docker spec (non-root, privileged false,
    CapDrop ALL, CapAdd empty, readonly rootfs, no-new-privileges, seccomp RuntimeDefault,
    no ports/mounts, bounded tmpfs/pids/memory/cpu/log config, ownership labels +
    `deployer.managed_reason=runtime_app_child`/`deployer.child=true`); creates/starts
    container, waits for exit (new optional `DockerEngineShape.waitContainer` live via
    dockerode `wait`), enforces timeout (force remove → `timedOut`), collects bounded
    redacted output (discarded from result summary), removes container in finally, runs
    local lease heartbeat loop; typed refusals (`invalid_job_payload`,
    `hardening_not_applied`, `node_job_lease_held`, `node_job_idempotency_conflict`,
    `node_job_lease_lost`, `node_id_mismatch`, engine/image unavailability) with safe
    dependency/manual path/message.
  - `modules/runtime/controllers/runtime-admin-job.controller.ts`: `MeshController`
    `door:'node'`, group `runtimeAdminJob`, `requireAdminDoor` (rejects service door),
    registered in `runtime-transport.module.ts` controllers + providers (store opened from
    `NODE_AGENT_DATA_DIR`, `DockerEngine` socket provider, service). Absent from
    `SERVICE_DOOR_PROCEDURES`/`nodeAgentContract`.
- Runtime:
  - `runtime-app.jobs.node-transport.ts`: `liveJobNodeAdminTransportPort` resolves admin
    socket (`NODE_AGENT_ADMIN_SOCKETS` map / `NODE_AGENT_ADMIN_SOCKET`), checks exists,
    `agentLink` + `createMeshClient<AdminNodeAgentJobApi>`, sends `runtimeAdminJob.exec`
    with lease/idempotency key (derived `runtime-job:<jobId>:<attempt>`), runs periodic
    heartbeat RPC while pending, validates nodeId/response schema, timeout, closes link,
    maps all transport/parse failures to typed `node-admin-transport` refusals with
    retryable flag; injectable options for tests.
  - `runtime-app.jobs.executors.ts`: node-task branch parses task payload, resolves
    workload image (or payload image+digest), applies process policy/hardening via
    `buildHardenedProcessSpec` + `applyProcessHardeningToSpec`, calls node transport with
    lease/attempt/idempotency/heartbeat, maps timeout → `job_timed_out` retryable and
    non-zero exit → `job_failed` retryable, returns `{taskId, exitCode, outputTruncated,
    timedOut}`; refusal maps response code/dependency/manualPath/retryable. Local task/
    schedule paths unchanged; kill switch/policy checks preserved.

## Typed refusals and degraded paths

- **Runtime-door:** refusals listed above; no live K8s/Nomad/Postgres exercised (fakes/
  in-memory repo). K8s provisioning requires registry `clusterId` (BYO env-only runner
  without `clusterId` now fails provisioning `dependency_missing`/`kubernetes-cluster-id`).
  Delete removes runtime-door-tracked NetworkPolicy/PDB only; runner-owned Deployment/
  Service/Job teardown remains a follow-up outside owned files. Nomad host-volume
  provisioning intentionally refuses/persists (never fakes).
- **Process gates:** cosign missing → `cosign_enforce_unavailable`; egress missing/unreadable
  → `egress_default_deny_unavailable`; approvals missing/policy/expired/consumed/denied →
  typed refusal with dependency `approval-workflow`; identity missing platform secret/
  unreachable fails closed. Live egress apply reports `pending` when no container/service
  carrying the egress policy label exists on the node, so process creation fails closed
  until process specs/ordering carry/label the workload (honest refusal, no fake enforced);
  tests use fake link/ports. Workload-principal approval filing/consumption needs I04.
  Sidecars retain legacy env-boolean hardening gates.
- **Hostname/ports:** missing active Traefik config/target, UDP port, invalid host/target,
  wrong provider/ref/scope, store failures → typed `hostname_routing_unavailable` /
  `ingress_provider_unavailable` refusals; no fake routed/exposed; existing project-domain/
  fleet-ingress routes not mutated (removal refuses typed manual path).
- **Sidecar secrets:** missing proof, wrong/cross-workload binding scope, revoked/expired
  binding, grant denied/revoked, pinned rotation mismatch, retired/unavailable platform
  secret, replayed/invalid step-up proof → typed `secret_binding_unavailable` (503 for
  unavailable, 412 otherwise); no partial env, values/proofs never in responses/audit/
  events/persisted spec. Node-agent start proof propagation pending snippet above.
- **Node jobs:** missing admin socket/transport, node id mismatch, lease held, idempotency
  conflict, lease lost, engine/image unavailable → typed `node-admin-transport`/
  `job-executor` refusals with retryable flags; engine failures never fabricate success;
  logs/output not returned in job result summary.

## Validation actually run

All targeted, sequential; no tsc/build/install/root lint/turbo. Formatting via `bun fmt`
on touched TS files.

- Manager combined runtime-app suite (22 files / **162 tests passed**):
  process-cosign/egress/approval port specs, g04 processes/controllers/rules,
  process-hardening controller/service/rules, network traefik/service/controller,
  ports traefik/service, sidecars env/service/controller/rules, jobs node-transport/
  node-executor/worker/lease.
- Manager deployment runtime-door suite (5 files / **283 tests passed**):
  deployment-runtime-door.lifecycle, runtime-door-provisioning.service, runtime-door.rules,
  deployment-execution-workflow.service, deployment.service.
- Manager node-agent feature 5 suite: `runtime-admin-job-store.spec.ts`,
  `runtime-admin-job.service.spec.ts`, `runtime-admin-job.controller.spec.ts`,
  `docker-engine.spec.ts` → **4 files / 28 tests passed**. `runtime-h04.controller.spec.ts`
  → **1 file / 9 tests passed** (sidecar start contract compatibility). `runtime-transport.spec.ts`
  currently fails at import of `runtime-transport.module.ts` with
  `ReferenceError: ExecSessionStore is not defined` (line 484) from a concurrent I04
  exec-session edit using a type-only import as a Nest value token — not an I01 change;
  re-run after I04 fixes its import (`ExecSessionStore` value export). I01's own
  admin-job controller spec passes.
- Manager contracts runtime-app: `modules/h04-contracts.spec.ts` → **1 file / 19 tests
  passed**.
- Worker runs (same worktree, pre-manager-wiring): feature 1 5 files/283; feature 2 port
  specs 3/3/4 + processes 13 + controllers 5 + hardening 2/17/16; feature 3 6 files/43;
  feature 4 4 files/25 + h04 19; feature 5 node-agent store 4/service 10/controller 3/
  docker-engine 11/runtime-transport 15/service-boot 5 and runtime node-transport 6/
  node-executor 5/worker 14/lease 10.

## Blockers / primary follow-ups

1. Apply `packages/contracts/node-agent/node/index.ts` `export * from './runtime-job'`
   (declaration emit/type resolution for deep import). Do not add group to
   `nodeAgentContract`/service-door allowlist.
2. I04: add `APPROVAL_ACTION_POLICIES` entries above; provide workload-principal approval
   filing/consumption or requester mapping (runtime sends `requesterId: claims.sub` via
   system-actor peer guard and never bypasses identity).
3. Node-agent sidecar start proof propagation snippet above + regenerate protocol/OpenAPI/
   schema/vectors/SDK/fake-agent/BFF snapshot for additive sidecar `envRefProofs` and start
   body. Update hand-written runtime SDK `sidecars.start` to send optional body.
4. Regenerate BFF OpenAPI snapshot/SDK/docs/literal allowlist/protocol artifacts for any
   contract changes; run repository gates after workspace build.
5. Apply default-on runtime transport snippets in CLI/Helm/compose/orchestrator (not
   edited per infra rule); note orchestrator `appMounts` runtime volume gap for
   `svc-runtime`; Nomad runtime host volume schema/env key (`NOMAD_RUNTIME_HOST_VOLUME`
   not in apiEnvSchema; use `NOMAD_HOST_VOLUME` or add schema key).
6. Concurrent I04 edit to `runtime-transport.module.ts` currently breaks node-agent boot
   with `ExecSessionStore is not defined` (type-only import used as value provider token);
   re-run `runtime-transport.spec.ts`/`service-boot.spec.ts` after I04 fixes.
7. Live K8s/Nomad/Postgres/Docker/network not exercised (fakes/in-memory/temp SQLite);
   live process egress readback fails closed until process workload labels/ordering; K8s
   clusterId requirement and runner-owned workload teardown; sidecars legacy gates.
8. Concurrent I02 changes to `runtime-app.platform-secret-bindings.*`/`secret-write` were
   preserved untouched; I01 feature 4 consumes the resolver API as-is.

## Commit plan

None — manager and workers never commit or push; primary integrates/commits. Suggested
grouping:
1. `feat(runtime): wire K8s/Nomad runtime-door provisioning into deployment lifecycle` —
   deployment module/service/workflow/runtime-door provisioning + specs + I01 doc.
2. `feat(runtime): enforce real process capability gates and action-bound approvals` —
   process service, hardening/g04 config, capability/approval ports, module wiring, specs.
3. `feat(runtime): add Traefik hostname routing and public port exposure providers` —
   network/ports Traefik adapters + module Traefik import + specs.
4. `feat(runtime): resolve sidecar secret env refs via platform-secret bindings` —
   sidecars env/service/controller/contracts + specs.
5. `feat(node-agent): add admin job executor and remote node job transport` —
   node-agent contract/store/service/controller/transport + runtime jobs transport/executor
   + specs.
6. `docs(feature-wave): add I01 integration handoff` — `docs/feature-wave/I01-integration.md`.
