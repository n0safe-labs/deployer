# F01 integration — runtime trust foundation

Bundle **F01** of the F-wave roadmap (`docs/feature-wave/F00-roadmap.md`): workload credential
lifecycle / node sync / verifier parity; production app-door security and runtime provisioning
gate; app-door hash-chained audit plus per-workload rate limits / quotas.

Worktree: `/Users/mathis/.local/share/opencode/worktree/fwave`, branch `fwave`.
Workers A (credentials), B (security/provisioning), C (audit/quota), D (transport wiring + boot
spec adaptation + integration doc). Nothing committed or pushed. F01-owned files only were edited;
excluded shared files are listed at the end and their snippets below are for the primary to apply.

## Status

- Credential format, Postgres projection, rotation/revocation, admin-socket sync, node-agent
  verifier and retired file registry: **landed and tested**.
- `RuntimeTransportModule` now wires C's governance store/audit/quota/policy into the Unix
  transport ports (integration worker D): **landed and tested**.
- Audit chain, quota, policy ports in `@deployer/effect-unix` and node-local SQLite store:
  **landed and tested**.
- Service-door secret-free assertion, relay/directory guards, `node.statePublic` projection,
  strict mount guard, runtime door explicit enablement and agent-container provisioning:
  **landed and tested**.
- Shared/excluded wiring (schema barrel/ownership, lockfile, compose/launchers, access audit,
  shared projection consumers, settings/entity validation, optional audit contract surface):
  **not edited by F01 — snippets in this document**.

## Slots and tables

### Global Postgres

- Migration **0239** — `packages/schema/migrations/global/20261216000000_0239_workload_credentials/migration.sql`
  (idempotent `CREATE TABLE/INDEX IF NOT EXISTS`).
- Table `workload_credentials` — Drizzle definition in
  `packages/schema/src/global/runtime/workload-token.ts`:
    - columns: `credential_id` (PK), `token_hash` (sha256 hex, unique), `organization_id`,
      `project_id`, `workload_id`, `service_id`, `deployment_id`, `environment`, `node_id`,
      `scopes` jsonb, `status` (`active` | `retiring` | `revoked`; default `active`), `generation`
      (>= 1), `issued_at`, `expires_at`, `rotated_from`, `overlap_expires_at`, `revoked_at`,
      `created_by`, `created_at`, `updated_at`.
    - indexes: unique `token_hash`; partial unique `workload_id` where `status = 'active'`;
      `(workload_id, status)`; `(node_id, status)`; `deployment_id`; `expires_at`.
- Slots **0240 and 0241 are intentionally unused** (node-local SQLite, no global migration).

### Node-local SQLite

- `agent.db` (node-agent `AgentStore`, appended migration step): tables
  `workload_credentials` (hash + claims projection only, `credential_id` PK, `token_hash`,
  `issuance` metadata, `scopes` JSON text, `status` check, `generation`, `issued_at`,
  `expires_at`, `rotated_from`, `overlap_expires_at`, `revoked_at`, `synced_at`; indexes on
  `token_hash`, `(workload_id, status)`) and `workload_credential_sync_state`
  (`id = 1`, `synced_at`). `replaceWorkloadCredentials` swaps projection + sync instant in one
  transaction.
- Separate `runtime-governance.db` (node-agent `local/runtime-audit-store/runtime-audit-store.ts`,
  directory created `0700`, file `0600`, in `resolveDataDir(...)`) with tables:
    - `runtime_audit_events` — `seq` PK, `occurred_at`, `workload_id`, `service_id`,
      `deployment_id`, `project_id`, `environment`, `node_id`, `action`, `procedure`, `method`,
      `path`, `scope`, `decision` (`allowed` | `denied` | `error`), `status`, `error_code`,
      `target_hash`, `request_id`, `prev_hash`, `hash` UNIQUE.
    - `runtime_audit_checkpoints` — `id` autoincrement PK, `head_seq`, `head_hash`, `digest`,
      `created_at`.
    - `runtime_quota_budgets` — PK `(workload_key, kind, window_start)` where `kind` is
      `request_window` | `mutation_window`, plus `count`, `updated_at`.
    - `runtime_quota_leases` — `lease_id` PK, `workload_key`, `kind` (`concurrency` | `stream`),
      `acquired_at`; index `(workload_key, kind)`.

### Ownership and schema barrel (primary applies — NOT edited by F01)

`packages/schema/src/global/runtime/index.ts`:

```ts
export * from './workload-token'
```

`packages/schema/src/ownership/table-ownership.ts` runtime section:

```ts
workload_credentials: 'runtime',
```

Without these, the migration spec still passes (`global-migrations.spec.ts` 4/4) because the
table is not exported from the barrel; the ownership spec will require the claim once exported.

## What is real

### 1. Workload credential lifecycle, sync and verifier parity

**Frozen token format** (`apps/api/tier/runtime/src/modules/deployment/services/workload-token/workload-token.ts`):

- Compact `header.payload.signature`, all parts base64url, HMAC-SHA256 keyed by raw UTF-8 bytes of
  the platform secret. Payload field order is part of the format (signature covers encoded bytes).
- Header exactly `{ alg: 'HS256', typ: 'DEPLOYER-WORKLOAD' }` (only those two keys).
- Claims exactly: `aud: 'deployer-runtime'`, `v: 1`, `jti` (credential id, non-empty), `gen`
  (positive int), `org`, `project`, `environment`, `service`, `sub` (= `service`), `workload`,
  `deployment`, `node` (agent node id), `scopes`, `iat`, `exp` (epoch seconds).
- TTL: 7 days (`604800` s); rotation overlap cap: 72 h (`259200` s). Scopes catalogue:
  `identity`, `discovery`, `logs.read`; default all three; unknown scope refused with
  `WorkloadTokenInvalidScopeError` (`RuntimeInvalid`). Missing/empty secret refuses mint with
  `WorkloadTokenMintError` (`RuntimeInvalid`); generation must be >= 1.
- Workload id is `${serviceId}:${environment}`; workflow injects `DEPLOYER_RUNTIME_TOKEN`,
  `DEPLOYER_RUNTIME_SOCKET` and `DEPLOYER_PLATFORM=deployer` on the executor env copy always.

**Runtime side** (`.../workload-token/*`):

- `WorkloadTokenRepository`: transaction loads project's `organizationId`, retires every active
  credential for the workload to `retiring` with `overlap_expires_at = min(now + clamped overlap,
expiresAt)`, computes `generation = max + 1`, mints, stores only `sha256(token)` hex plus
  claims metadata (`rotated_from` = prior active), and returns the node-filtered sorted sync
  snapshot. Revoke flips status to `revoked` + `revoked_at` (idempotent) and returns the updated
  snapshot. Plaintext token is only returned to the caller, never stored or synced.
- `WorkloadTokenService`: `issueForDeployment` and `revokeCredential` resolve platform secret
  through `PlatformSecret`, resolve the node agent id via `node.statePublic.agentId` over the
  ADMIN socket, persist, then push the projection snapshot over the ADMIN socket
  (`workload.credentials`). Default gateway reads `NODE_AGENT_ADMIN_SOCKET` or
  `DEFAULT_AGENT_ADMIN_SOCKET`, refuses immediately when the socket file is absent, uses a 5 s
  timeout, always closes its link, and never falls back to service/node socket.
- `DeploymentExecutionWorkflow` uses an optional injected `WorkloadTokenServiceShape`, defaulting
  to `createDeploymentWorkloadTokenService(host)`. Failure to mint/persist/sync throws inside the
  lifecycle try and fails the deployment attempt (no token-less workload launch).

**Node-agent verifier** (`modules/runtime/services/workload-token-verifier.service.ts`):

- No token file registry any more (`NODE_AGENT_RUNTIME_TOKENS_FILE` retired; removed from the
  runtime transport spec).
- Strict parse exactly as frozen format; verifies HS256 signature against current
  `NodeState.config.platformSecret` plus `platformSecretPrevious[].value` (constant time, all
  accepted secrets); requires `claims.node === NodeIdentity.nodeId`.
- Looks up projection sync state in `AgentStore` (null => `503 WORKLOAD_CREDENTIALS_NOT_SYNCED`),
  then credential by `jti`; compares token sha256 against stored hash, node, deployment,
  `credentialId/organizationId/projectId/workloadId/serviceId/environment/generation` and scope
  set; rejects revoked; enforces `min(credential.expiresAt, claims.exp * 1000) > now`; retiring
  credentials must have live `overlapExpiresAt > now` else `WORKLOAD_CREDENTIAL_RETIRED`.
- Returns `WorkloadPrincipal` using the **credential's** `workloadId`, `serviceId`,
  `deploymentId`, `projectId`, `environment`, `node`, claim scopes and effective `expiresAt`.
- Typed `UnixAuthError` failures (status/code): `401 WORKLOAD_TOKEN_MISSING`,
  `401 WORKLOAD_TOKEN_MALFORMED`, `401 WORKLOAD_TOKEN_UNSUPPORTED`,
  `401 WORKLOAD_TOKEN_SIGNATURE_INVALID`, `401 WORKLOAD_TOKEN_WRONG_NODE`,
  `401 WORKLOAD_TOKEN_WRONG_DEPLOYMENT`, `401 WORKLOAD_TOKEN_CLAIMS_MISMATCH`,
  `401 WORKLOAD_TOKEN_EXPIRED`, `401 WORKLOAD_CREDENTIAL_UNKNOWN`,
  `401 WORKLOAD_CREDENTIAL_HASH_MISMATCH`, `401 WORKLOAD_CREDENTIAL_REVOKED`,
  `401 WORKLOAD_CREDENTIAL_RETIRED`, `503 WORKLOAD_CREDENTIALS_NOT_SYNCED`,
  `500 WORKLOAD_PLATFORM_SECRET_MISSING`, `500 WORKLOAD_CREDENTIAL_STORE_UNAVAILABLE`. Messages
  never contain token/secret material.
- Admin sync (`WorkloadCredentialsController` + `WorkloadCredentialSync`, registered in
  `RuntimeModule`): `door: 'node'`, `requireNodeDoor`, contract only `workload.credentials`;
  absent from `SERVICE_DOOR_PROCEDURES`, so only the admin socket carries it. Snapshot `nodeId` and
  every credential `nodeId` must equal this agent's `NodeIdentity.nodeId`, else typed
  `WorkloadCredentialSyncRefused` (validation). `replaceWorkloadCredentials` persists
  atomically.

**Runtime transport wiring (worker D)** (`transport/runtime-transport.module.ts`):

- Providers beside `RUNTIME_ROUTER`: `RuntimeGovernanceStore` (async factory from ConfigService
  `NODE_AGENT_DATA_DIR` -> `resolveDataDir(...)` -> `openRuntimeGovernanceStore`),
  `RuntimeAuditService` (`new RuntimeAuditService.live(store)`), `RuntimeQuotaService`
  (`new RuntimeQuotaService.live(store)`), `RuntimePolicyService`
  (`new RuntimePolicyService.live()`).
- `UnixTransport` factory injects all three and passes `ports.auditSink = audit`,
  `ports.rateLimiter = quota`, `ports.policy = policy` beside `run/auth/contextBuilder/probe/files`.
- Disabled-by-default decision: `RuntimeGovernanceStore` is opened eagerly by Nest even when
  `NODE_AGENT_RUNTIME_ENABLED` is false/absent (so `runtime-governance.db` is created/migrated at
  boot in the data dir); the transport still returns `DisabledRuntimeTransport`, binds no socket,
  skips OpenAPI generation and serves nothing. Tests set a temp `NODE_AGENT_DATA_DIR`.

### 2. Security gates and runtime provisioning

**Service door secret-free gate (P0-1)** — `transport/service-door.ts`,
`transport/service-door.security.ts`, assertion called in `MeshTransportService.onApplicationBootstrap`
before routers/bind:

- `SERVICE_DOOR_PROCEDURES` is frozen and derived from frozen
  `SERVICE_DOOR_PROCEDURE_METADATA`; every id has `secretFree: true` + `purpose`. Golden list:
  `directory.register`, `directory.unregister`, `directory.resolve`, `directory.snapshot`,
  `relay.call`, `logs.stream`, `probe.exec`, `access.verify`, `roster.check`, `roster.view`,
  `node.fleetSecrets`, `node.labels`, `node.statePublic`, `node.status`, `node.egress`.
- `assertServiceDoorSecretFree` refuses missing allowlist, duplicates, missing metadata,
  non-`group.key` ids, ids absent from the contract, and any contract output field path that is
  secret-like (`secret/token/password/credential`, exact secret keys, `edge.*`,
  `sealed-secret`). `node.statePublic` output fields must be exactly `agentId`, `configured`,
  `nodeId`, `setupState`, `strategy`. Throws `ServiceDoorSecurityError` (`code:
'SERVICE_DOOR_SECURITY_REFUSED'`) during boot.
- Never on service door: `node.state`, `node.settings`, `node.configure`, `roster.setting`,
  `roster.credential`, `roster.rotate`, `roster.token`, `roster.join` (asserted in spec).

**Relay and directory guards (P0-2)** — `transport/control-plane.guard.ts`, relay/directory
controllers and `MeshDirectory`:

- Relay denies control-plane groups `access`, `directory`, `node`, `relay`, `roster` on every
  non-admin door (service, peer, door-less legacy), including contract-id 8-hex prefixed paths
  and nested segments (`['relay','call']`); only context `door === 'admin'` bypasses. The runtime
  service's legitimate nested `['mesh','node',<containers|events|images|runtime>,...]` stays
  allowed. Refusal is `MeshNotAuthorized`.
- `directory.register` / `unregister` require local door `service` or `admin`; peer door refused
  with `MeshNotAuthorized` (`replicas register over the local service door, never a remote peer
door`). `resolve` / `snapshot` remain peer-serviceable.
- `MeshDirectory.register` validates addresses: parseable `ws/wss/http/https`, no credentials,
  whitespace or NUL; refuses path markers `/run/deployer`, `.sock`, `deployer-node`,
  `deployer-runtime`; refuses node-agent peer port; refuses an address resolving to the local or
  known peer agent endpoint; refuses overwriting a replica id owned by another node. `unregister`
  only removes a replica owned by this node (returns false otherwise).

**Public node projection (P0-3)** — `modules/node/services/node-state/node-state-public.ts`:
`NODE_STATE_PUBLIC_FIELDS` frozen to five fields; `NodeState.statePublic()` maps through
`projectNodeStatePublic` field-by-field (never spreads config). `node.statePublic` returns only
`{ agentId, configured, nodeId, setupState, strategy }`.

**Strict mount guard (P0-4)** — `runtime/.../mount-guard/mount-source.guard.ts`:

- Deny list checked first: Docker socket, `/run/deployer-node`, `/run/deployer-node-admin`,
  `/run/deployer-runtime`, `/var/lib/deployer/node-agent`, `/app/data`, `/proc`, `/sys`, `/dev`,
  traversal/NUL.
- Absolute host binds allowed only under `/srv`, `/data`, `/cache`; relative/named sources must be
  valid named volumes (`^[A-Za-z0-9][A-Za-z0-9_.-]*$`) and not reserved platform volumes
  (`deployer-node-runtime`, agent run/admin/data, `api_local_db_data_prod`); empty source allowed
  only for volumes/tmpfs. Refusal is typed `RuntimeInvalid`.
- Docker, Swarm, Kubernetes, Nomad runners validate `deployment.mounts` + `runtimeRunnerOptions.mounts`;
  Compose validates resolved user service mounts and local-compose execution (platform pod-config
  bind mounts are exempt). Manifest layer-1 allowlist already exists in
  `packages/contracts/project/modules/manifest/schemas.ts`; shared saved-config validation
  snippets are below.

**Runtime door provisioning (explicit, off by default)**:

- `packages/node/agent-container/src/agent-container.ts`:
    - constants `NODE_AGENT_RUNTIME_VOLUME='deployer-node-runtime'`,
      `NODE_AGENT_RUNTIME_DIR='/run/deployer-runtime'`,
      `NODE_AGENT_RUNTIME_SOCKET_PATH='/run/deployer-runtime/runtime.sock'`, env names
      `NODE_AGENT_RUNTIME_ENABLED`, `NODE_AGENT_RUNTIME_SOCKET`, `NODE_AGENT_RUNTIME_VOLUME`.
    - typed error `NodeAgentRuntimeProvisioningError` (`code: 'NODE_AGENT_RUNTIME_PROVISIONING_REFUSED'`).
    - options `runtimeEnabled?: boolean` (default false), `runtimeSocketPath?: string`,
      `runtimeVolume?: string`; validation refuses socket outside `/run/deployer-runtime/`, socket
      equal to node/admin socket, traversal/NUL, invalid/reserved volume names, negative/non-integer
      uid/gid.
    - `nodeAgentContainerEnv` always emits `NODE_AGENT_RUNTIME_ENABLED=true|false` and
      `NODE_AGENT_RUNTIME_SOCKET=...`; `nodeAgentContainerSpec` bind-mounts the dedicated runtime
      volume into the agent container. `ensureNodeAgentContainer` chowns the runtime dir best-effort
      when disabled, and fails closed with `NodeAgentRuntimeProvisioningError` when enabled but the
      runtime volume dir cannot be provisioned.
- Runtime runners (`workload-runtime.guard.ts`): `resolveWorkloadRuntimeProvisioning` enables only
  on `true`/`1`; validates dedicated socket inside runtime dir, not node/admin socket, dedicated
  named volume not agent run/admin/data/local-DB volume, owner UID/GID integer
  `0..2147483647`; refusal typed `RuntimeInvalid`.
    - Disabled (default): workload env strips all `DEPLOYER_RUNTIME_*` and `DEPLOYER_PLATFORM`
      keys; no runtime volume mounted, even if requested.
    - Enabled: Docker and Swarm mount only the dedicated runtime volume; supplied
      `DEPLOYER_RUNTIME_SOCKET` must match the resolved socket; Compose passes env through; Kubernetes
      and Nomad refuse enabled with typed `RuntimeInvalid` (no hostPath/admin fallback).
- Orchestrator `services-tier-provisioner.service.ts`: removes `/app/data` mount and
  `NODE_LOCAL_DB_PATH` from every tier app; adds `tierRuntimeDoorProvisioning(process.env)`
  (`true|1` only, validates socket inside `/run/deployer-runtime/`, dedicated non-agent volume);
  only `svc-runtime` receives `NODE_AGENT_RUNTIME_ENABLED=true` + socket/volume when enabled, or
  explicit `NODE_AGENT_RUNTIME_ENABLED=false` when disabled (other apps get none). `ADMIN_DOOR_APPS`
  stays `fleet`, `runtime`.

### 3. App-door audit, quota and policy

**Transport ports** (`@deployer/effect-unix`, exported from `src/index.ts`):

- `ports.policy?: UnixPolicyShape` (`authorize(input)`), `ports.rateLimiter?: UnixRateLimiterShape`
  (`check(input)`, optional `release`), `ports.auditSink?: UnixAuditSinkShape` (`record(entry)`).
- Pipeline order: request id -> health/spec -> prefix -> body limit -> bearer -> auth -> context
  -> **policy** -> **rate/quota** -> **audit** -> handler/response. Calls without bearer still
  fail 401 before policy/quota/audit.
- Policy denial enforce => audited `denied` 403 `FORBIDDEN`; shadow => denial logged and request
  proceeds; unknown procedure policy allows through so router answers 404 as before.
- Quota refusal => 429 with `retry-after: ceil(retryAfterMs / 1000)` header and JSON body
  `{ code, message, requestId, retryAfterMs }`; accepted quota leases are released once on
  response finish/close/error. Limiter failure is fail-closed 503 `RATE_LIMIT_UNAVAILABLE`
  (audited `error`). Policy/limiter failure log message is fixed; no token/header/body logged.
- Audit:
    - `UnixAuditEntry` immutable fields: `workloadId`, `serviceId`, `deploymentId`, `projectId`,
      `environment`, `nodeId`, `action`, `procedure`, `method`, `pathname` (URL pathname only, never
      query), `scope`, `decision`, `status`, `errorCode`, `targetHash` (SHA-256 of versioned
      canonical `['unix-audit-target/v1', METHOD, pathname]`), `requestId`, `occurredAt` (from Effect
      `Clock`). No token, authorization header, raw headers, body, query or secret can be represented;
      runtime-audit rule projects allow-listed fields explicitly and drops extras.
    - Mutation admission (non-GET/HEAD/OPTIONS) requires an audit entry before the handler; missing
      or failing sink => 503 `AUDIT_UNAVAILABLE`, handler never runs. Outcomes (allowed/denied/
      error status) are also recorded after the handler; if a read's outcome append fails after
      headers are sent the failure is logged only and the response stands; if no response was
      written yet it fails closed 503 `AUDIT_UNAVAILABLE`.
    - `RuntimeAuditService` maps store failures to typed `AuditUnavailableError` (fixed message).
- Audit chain (`modules/runtime/rules/runtime-audit/runtime-audit.ts`):
    - `RUNTIME_AUDIT_HASH_VERSION='runtime-audit/v1'`, genesis `prev_hash` = 64 zeros; event hash =
      SHA-256 of positional JSON array `[version, seq, occurredAt, workloadId, serviceId,
deploymentId, projectId, environment, nodeId, action, procedure, method, pathname, scope,
decision, status, errorCode, targetHash, requestId, prevHash]`. Insert is transactional and
      reads the current head to assign `seq`/`prevHash`.
    - Checkpoints digest = SHA-256 of
      `['runtime-audit-checkpoint/v1', headSeq, headHash]`.
    - `verifyRuntimeAudit` returns `{ ok, checked, headSeq, headHash, firstBroken?: { seq, reason } }`
      with reasons `seq-gap`, `prev-link`, `hash-mismatch`, `checkpoint-digest`, `checkpoint-head`,
      `checkpoint-order`; catches tamper, deletion, reorder, forged/truncated checkpoint heads.
    - `RuntimeAuditService.verify()`, `.checkpoint()` (Clock timestamp), `.events()`, `.exportJsonl()`
      (ordered by seq, one JSON event per line, no trailing newline).
- Quota (`RuntimeQuotaService` + `RuntimeGovernanceStore.acquireQuota`):
    - defaults (`RUNTIME_QUOTA_DEFAULTS`): request sliding window `60_000 ms` / max `120`;
      mutation fixed window `60_000 ms` / max `30`; concurrency max `8`; streams max `2`; lease
      retry hint `1_000 ms`.
    - quota key strictly `JSON.stringify([workloadId, deploymentId])` from verified principal; no
      token/header/body/query/IP enters key or rows.
    - request window is in-process `LocalSlidingWindowStore`; mutation budget and concurrency/stream
      leases are one SQLite transaction (refusal consumes neither budget nor lease). Refusal codes:
      `TOO_MANY_REQUESTS` (request window), `QUOTA_EXCEEDED` (mutation/concurrency/stream).
      Store failure => `RateLimitUnavailableError` fail-closed 503. `checkpoint` release deletes
      lease by `(leaseId, workloadKey)`.
- Policy (`RuntimePolicyService`, default `enforce`):
    - `/v1/meta` -> `meta.info` scope null; `/v1/meta/whoami` -> `meta.whoami` scope null;
      `/v1/discovery/services` -> `discovery.list` scope `discovery`;
      `/v1/discovery/services/{name}` (or concrete `/v1/discovery/services/<name>`) ->
      `discovery.resolve` scope `discovery`; `/v1/logs` -> `logs.query` scope `logs.read`; unknown
      procedures pass through. Missing scope => 403 FORBIDDEN; shadow mode logs and continues.
      Controller scope checks remain in place (defence in depth).
- Audit export/verification surface: no contract/BFF procedure was added and there is no polling
  loop. `RuntimeAuditService` (`verify` / `checkpoint` / `events` / `exportJsonl`) is wired in the
  runtime transport module and available in the app-wide Effect context; snippet below shows how
  the primary can expose it on an admin-only contract/BFF surface.

## Degraded / refused paths (exact behaviour)

- Runtime door disabled/absent: no Unix runtime socket, `DisabledRuntimeTransport` state `closed`,
  no OpenAPI generation. Governance DB may still be opened at boot.
- Admin socket absent/unavailable for credential sync: `WorkloadCredentialSyncError`
  (`dependency_missing`, reason `the admin socket is not available` or timeout/refusal) — deployment
  issue fails; no service/node socket fallback.
- Missing/empty platform secret on runtime side: `WorkloadTokenMintError` (`RuntimeInvalid`);
  on node verifier: `500 WORKLOAD_PLATFORM_SECRET_MISSING`.
- Missing project / DB unavailable: `WorkloadCredentialStoreError` (`dependency_missing`).
- Revoke unknown credential: `WorkloadCredentialNotFoundError` (`not_found`).
- Snapshot bound to another node: `WorkloadCredentialSyncRefused` (validation); non-admin caller:
  `MeshLocalOnly` via `requireNodeDoor`; peer door never serves `workload.credentials`.
- Node verifier typed codes listed above incl. 503 not-synced, wrong node/deployment, expired,
  revoked, retired overlap expired, hash/claims mismatch, malformed/unsupported/signature invalid,
  store unavailable.
- Audit sink unavailable (store closed/read-only/corrupt): mutations 503 `AUDIT_UNAVAILABLE` before
  handler; read outcome failure after response is logged only; if no response written then 503.
- Quota service/store failure: 503 `RATE_LIMIT_UNAVAILABLE` fail-closed (never allowed); quota
  refusal 429 with retry-after; policy refusal 403.
- Runtime runners `NODE_AGENT_RUNTIME_ENABLED` disabled: no runtime volume, `DEPLOYER_RUNTIME_*` /
  `DEPLOYER_PLATFORM` stripped from workload env. Enabled with invalid socket/volume/owner: typed
  `RuntimeInvalid`. Enabled on Kubernetes or Nomad: typed `RuntimeInvalid` with message `The
kubernetes runner cannot mount the node-local workload runtime socket volume; disable
NODE_AGENT_RUNTIME_ENABLED or deploy this service with docker_compose` (and `nomad runner`
  equivalent).
- Orchestrator runtime provisioning enabled with invalid socket/volume: throws `Error` from
  `tierRuntimeDoorProvisioning` before scheduling.
- Agent container runtime door enabled with missing/invalid volume dir/socket/owner or chown
  failure: `NodeAgentRuntimeProvisioningError` (`NODE_AGENT_RUNTIME_PROVISIONING_REFUSED`);
  disabled: runtime dir chown failure swallowed, door stays off.
- Service door security assertion failure: `ServiceDoorSecurityError`
  (`SERVICE_DOOR_SECURITY_REFUSED`) aborts agent boot before sockets bind.
- Relay/directory policy refusals: `MeshNotAuthorized`; directory invalid address / hijack refusal
  also `MeshNotAuthorized`.
- Mount guard refusal: `RuntimeInvalid` naming denied source/rule/allowlist.

## Shared / excluded snippets the primary must apply

F01 did not edit these files. Apply in the integration pass.

### 1. Node-agent container launchers (runtime options from env)

Every caller of `ensureNodeAgentContainer` — orchestrator
`modules/setup-cluster/services/node-agent-launcher.service.ts`,
`modules/upgrade/upgrade-coordinator.service.ts`, and shared
`mesh-node/node-agent-bootstrap/node-agent-bootstrap.service.ts`,
`mesh-node/agent-rollout/agent-rollout.service.ts` — must spread explicit runtime options:

```ts
const runtimeEnabled = ['true', '1'].includes(
    (process.env.NODE_AGENT_RUNTIME_ENABLED ?? '').trim().toLowerCase()
)
const runtimeSocketPath =
    process.env.NODE_AGENT_RUNTIME_SOCKET?.trim() || undefined
const runtimeVolume = process.env.NODE_AGENT_RUNTIME_VOLUME?.trim() || undefined

await ensureNodeAgentContainer(engine, {
    image,
    runtimeEnabled,
    ...(runtimeSocketPath === undefined ? {} : { runtimeSocketPath }),
    ...(runtimeVolume === undefined ? {} : { runtimeVolume }),
})
```

Passing only `{ image }` leaves `runtimeEnabled` false and the agent env explicitly
`NODE_AGENT_RUNTIME_ENABLED=false`.

### 2. Swarm node-agent spec (`packages/platform-supervisors/src/node-agent/node-agent-swarm-spec.ts`)

Add options `runtimeEnabled?: boolean`, `runtimeSocketPath?: string`; import
`NODE_AGENT_RUNTIME_DIR`, `NODE_AGENT_RUNTIME_VOLUME` from `@deployer/node-agent-container`:

```ts
env: nodeAgentContainerEnv({
    advertiseUrl: options.advertiseUrl ?? null,
    wireguard: options.wireguard,
    port: options.port,
    version: options.image,
    runtimeEnabled: options.runtimeEnabled === true,
    ...(options.runtimeSocketPath === undefined
        ? {}
        : { runtimeSocketPath: options.runtimeSocketPath }),
}),
// in mounts:
...(options.runtimeEnabled === true
    ? [
          {
              type: 'volume',
              source: NODE_AGENT_RUNTIME_VOLUME,
              target: NODE_AGENT_RUNTIME_DIR,
              readOnly: false,
          },
      ]
    : []),
```

### 3. Compose: local DB removal + runtime door volume/env

`infra/docker/compose/common/api/docker-compose.config.services.yml` and
`infra/docker/compose/docker-compose.services.dev.yml`:

- Remove `api_local_db_data_dev:/app/data` and `NODE_LOCAL_DB_PATH: /app/data/local.db` from the
  tier app services (`svc-health`, `svc-identity`, `svc-project`, `svc-runtime`, `svc-fleet`,
  `svc-bff`; any dev service with the same mount). Keep orchestrator/setup local DB only while
  setup still writes `node_config`; remove once P0-3 shared consumers land.
- Node-agent compose (`common/node-agent/docker-compose.config.yml`) and `svc-runtime` (when
  runtime door enabled), plus any setup/API/orchestrator container that calls
  `ensureNodeAgentContainer` (so chown fails closed only when enabled):

```yaml
# node-agent + svc-runtime (svc-runtime only when runtime door enabled)
volumes:
    - deployer-node-runtime:/run/deployer-runtime
environment:
    NODE_AGENT_RUNTIME_ENABLED: ${NODE_AGENT_RUNTIME_ENABLED:-false}
    NODE_AGENT_RUNTIME_SOCKET: ${NODE_AGENT_RUNTIME_SOCKET:-/run/deployer-runtime/runtime.sock}
    NODE_AGENT_RUNTIME_VOLUME: ${NODE_AGENT_RUNTIME_VOLUME:-deployer-node-runtime}
```

Top-level named volume (explicit name so workloads and agent resolve the same volume):

```yaml
volumes:
    deployer-node-runtime:
        name: deployer-node-runtime
```

Kubernetes/Nomad runners already refuse enabled runtime door with typed `RuntimeInvalid`; do not
add hostPath or admin-socket fallback there.

### 4. P0-5 access audit hardening (`apps/api/tier/orchestrator/src/main.ts` + shared)

`apps/api/tier/orchestrator/src/main.ts`: replace `accessAudit: 'report'` with
`accessAudit: 'strict'` and declare the access middleware on every orchestrator controller
procedure (the ledger only shrinks; undeclared procedures refuse boot).

`apps/api/shared/src/server/access-audit/access-audit.ts`:

```ts
const mode = options.mode ?? 'strict'
if (mode === 'off' || mode === 'report') {
    if (process.env.NODE_ENV === 'production') {
        throw new Error(
            `access-audit mode '${mode}' is refused in production; use 'strict'`
        )
    }
    if (mode === 'off') return
}
// keep existing report logging + strict refusal + armAuthzEnforce(covered)
```

Preserve the existing shadow decision log (`recordShadowDecision` / `[authz] would deny ...`) and
the per-area clamp (`enforceCovered` arm from strict + empty ledger) in
`apps/api/shared/src/core/authz/access-policy/access-policy.ts`. Add/extend
`access-policy.spec.ts` (and `access-audit.spec.ts`) assertions that per-area `enforce` stays
clamped to `shadow` before the boot audit arms it, flips only after `armAuthzEnforce(true)`, and
that production refuses `report`/`off`.

### 5. P0-3 shared projection consumers

- `apps/api/shared/src/core/modules/node-state/node-state.module.ts`: keep `NodeConfigRepository`
  backed by the agent's admin door (`agentNodeRecords({ door: 'admin' })` — already present) and
  migrate remaining local-SQLite fallback consumers that only need read facts to the service-door
  projection (`readNodePublicState` / `node.statePublic`: `agentId`, `configured`, `nodeId`,
  `setupState`, `strategy`). Never read `node.state`, `node.settings`, `roster.setting` on the
  service door; they are admin/node-door only.
- `apps/api/shared/src/core/modules/database/local/local-database.module.ts`: do not require
  `local.db`/`NODE_LOCAL_DB_PATH` for tier apps that only need Postgres; make local DB optional
  (lazy or explicit local-only flag) instead of opening `/app/data/local.db` at boot.
- `apps/api/shared/src/core/modules/auth/auth.module.ts`: stop requiring a local-node bootstrap
  platform secret path for tier apps; obtain the platform secret ring through the admin-backed
  node-config repository or supplied explicit secret. Missing secret in a non-admin app must be a
  typed failure, not a silent fallback to a container-local SQLite.
- `apps/api/shared/src/core/modules/mesh-node/mesh-node.module.ts` / any admin client must use
  `agentNodeRecords({ door: 'admin' })` only where the admin socket is mounted; service-door
  readers use `readNodePublicState` and the five-field schema.

### 6. P0-4 settings/entities validation + manifest normalization

Shared validator in
`packages/contracts/entities/src/entities/configuration/service-volume.schema.ts` (mirror of the
runner guard; refuse in schema AND resolver):

```ts
export const SERVICE_VOLUME_BIND_ALLOWLIST = [
    '/srv',
    '/data',
    '/cache',
] as const
export function serviceVolumeSourceViolation(input: {
    readonly type?: ServiceVolumeType
    readonly source?: string
}): string | null {
    const source = input.source?.trim()
    if (!source) return null
    if (source.includes('\0'))
        return 'volume source must not contain a NUL byte'
    if (source.split(/[\\/]/).includes('..'))
        return 'volume source must not contain ".." traversal'
    const denied = [
        '/var/run/docker.sock',
        '/run/deployer-node',
        '/run/deployer-node-admin',
        '/run/deployer-runtime',
        '/var/lib/deployer/node-agent',
        '/app/data',
        '/proc',
        '/sys',
        '/dev',
    ]
    if (denied.some((root) => source === root || source.startsWith(`${root}/`)))
        return `volume source ${source} is on the platform deny list`
    if (source.startsWith('/')) {
        if (input.type === 'volume') return 'host paths require type: bind'
        return SERVICE_VOLUME_BIND_ALLOWLIST.some(
            (root) => source === root || source.startsWith(`${root}/`)
        )
            ? null
            : `absolute bind source must be under ${SERVICE_VOLUME_BIND_ALLOWLIST.join(', ')}`
    }
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(source))
        return 'volume source must be a named volume or allowlisted host path'
    return null
}
```

Call it from:

- `apps/api/tier/runtime/src/modules/deployment/services/settings-to-service-config/settings-to-service-config.ts`
  when mapping `runtime.volumes` (`kind`/`source`/`target`) — refuse/drop invalid entries rather
  than persist arbitrary bind sources; use it before writing `builderConfig.volumeMounts`.
- `apps/api/tier/runtime/src/modules/deployment/services/deployment-request-resolution/deployment-request-resolution.ts`
  `parseVolumeMounts` — validate each row (and convert typed `volumes` rows to mounts) before
  returning `RuntimeRunnerOptions['mounts']`; keep typed `bind`/`volume` semantics rather than
  silently accepting a host path as a volume.
- `apps/api/tier/runtime/src/modules/deployment/services/settings-to-service-config/settings-to-service-config.spec.ts`
  and `deployment-request-resolution.spec.ts`: add refusal tests for `/etc`, `/app/data`,
  `/run/deployer-runtime`, `/var/run/docker.sock`, `..`, reserved volumes; allow `/srv`, `/data`,
  `/cache`, named volumes.
- `apps/api/tier/project/src/modules/manifest/services/manifest-diff.ts` legacy string ↔ object
  normalization (`mountToVolume` / `volumeToMount`): parse `source:target[:ro]` into the manifest
  volume object with validation, emit object form rather than raw legacy strings, and call the
  same shared validator so a legacy `builderConfig.volumeMounts` string cannot bypass the schema.
  Example:

```ts
function volumeToMount(volume: {
    source: string
    target: string
    readOnly?: boolean
}) {
    return `${volume.source}:${volume.target}${volume.readOnly ? ':ro' : ''}`
}
export function mountToVolume(mount: string) {
    const [source, target, mode, ...rest] = mount.split(':')
    if (!source || !target || rest.length > 0) return null
    if (mode !== undefined && mode !== 'ro') return null
    const violation = serviceVolumeSourceViolation({ source })
    if (violation !== null) return null
    return mode === 'ro'
        ? { source, target, readOnly: true }
        : { source, target }
}
// emit: volumes: mounts.flatMap((m) => { const v = mountToVolume(m); return v ? [v] : [] })
```

Manifest schema layer-1 allowlist (`packages/contracts/project/modules/manifest/schemas.ts`)
already enforces named volume or `/srv|/data|/cache`; keep it as the file-level gate.

### 7. P0-1 structural mesh-router/contracts secretFree metadata

Owned frozen catalogue + boot assertion are already enforced in
`apps/api/tier/node-agent/src/transport/service-door.ts` and `service-door.security.ts`. To make
the metadata structural in the shared mesh router (primary), add to
`packages/mesh/router/src/mesh-router.options.ts`:

```ts
export type ServiceProcedureMetadata = {
    readonly secretFree: true
    readonly purpose: string
}
export type MeshRouterBuildOptions = {
    readonly contract: unknown
    readonly serviceProcedures?: readonly string[]
    /** Every allowlisted id must carry an explicit frozen secret-free classification. */
    readonly serviceProcedureMetadata?: Readonly<
        Record<string, ServiceProcedureMetadata>
    >
}
```

and in the resolver / service-door assertion require `serviceProcedures` when splitting doors,
refuse an id whose metadata lacks `secretFree: true`, and walk the contract output schema for
secret-like fields before binding. Until that lands in `packages/mesh/router`, the node-agent boot
assertion is the enforcing gate. Keep `node.state` / `node.settings` / `roster.setting` out of the
service allowlist in contracts.

### 8. Audit export/verification surface

`RuntimeAuditService` already exposes:

```ts
RuntimeAuditService['Service'] = UnixAuditSinkShape & {
    verify(): Effect.Effect<RuntimeAuditVerification, AuditUnavailableError>
    checkpoint(): Effect.Effect<RuntimeAuditCheckpoint, AuditUnavailableError>
    events(): Effect.Effect<readonly RuntimeAuditEvent[], AuditUnavailableError>
    exportJsonl(): Effect.Effect<string, AuditUnavailableError>
}
```

No contract/BFF edits were made and no polling loop was added. Minimal admin-only wiring if the
primary wants an operator surface:

1. Add a contract module (e.g. `packages/contracts/node-agent/node/runtime-audit.ts`) with three
   procedures: `verify` -> `RuntimeAuditVerification`, `checkpoint` -> `RuntimeAuditCheckpoint`,
   `export` -> `{ jsonl: string; headSeq: number }`, using `standard.zod(...,
'runtimeAudit')` and standard domain error contracts; export from
   `packages/contracts/node-agent/node/index.ts`.
2. Add an admin-only `MeshController` (`door: 'node'`, not in `SERVICE_DOOR_PROCEDURES`) whose
   methods call `requireNodeDoor(context)` then resolve `RuntimeAuditService` from Effect context
   and yield `verify()` / `checkpoint()` / `exportJsonl()`; register the controller in
   `RuntimeModule` or `MeshDomainModule`.
3. BFF (if desired): expose read-only `GET` verify/export via the admin socket client in the
   fleet/runtime admin apps (`ADMIN_DOOR_APPS` stays `fleet`, `runtime`); never public, never
   poll — operator action/export only. JSONL export is ordered by `seq` with no trailing newline.

### 9. Package barrel/exports

- `packages/effect/unix/src/index.ts` already exports audit, policy and rate-limit ports/errors
  (C's changes); no further barrel edit needed.
- `packages/contracts/node-agent/index.ts` already `export * from './mesh'` and `'./node'`; if the
  audit contract is added under `node/`, exporting it from `node/index.ts` is sufficient.
- `apps/api/tier/node-agent/package.json` already adds `"@deployer/rate-limit": "*"`. No
  `bun.lock` edit was made by F01; primary workspace lock line to apply under
  `apps/api/tier/node-agent.dependencies` (alphabetical):

```jsonc
"@deployer/orpc-utils": "*",
"@deployer/rate-limit": "*",
"@deployer/runtime-app-contracts": "*",
```

C created an untracked workspace symlink
`apps/api/tier/node-agent/node_modules/@deployer/rate-limit -> ../../../../../../packages/rate-limit`
for local resolution; it is ignored and must never be committed.

## Validation run

All commands executed on the worktree; no `tsc` / `bun x tsc` / root build-type tasks were run.

| Command (cwd)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `bun --bun vitest run src/unix-transport.spec.ts src/unix-transport.auth.spec.ts src/unix-transport.fakes.spec.ts src/unix-transport.lifecycle.spec.ts src/unix-transport.governance.spec.ts` (`packages/effect/unix`)                                                                                                                                                                                                                                                                                                                                                                                                                                                | 5 files, 36 tests passed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `bun --bun vitest run src/modules/deployment/services/workload-token src/modules/deployment/services/deployment-execution-workflow/deployment-execution-workflow.service.spec.ts src/modules/runners/base/mount-guard/mount-source.guard.spec.ts src/modules/runners/compose/compose-runtime-runner.service.spec.ts src/modules/runners/docker/docker-runtime-runner.service.spec.ts src/modules/runners/swarm/swarm-runtime-runner.service.spec.ts src/modules/runners/kubernetes/kubernetes-runtime-runner/kubernetes-runtime-runner.service.spec.ts src/modules/runners/nomad/nomad-runtime-runner/nomad-runtime-runner.service.spec.ts` (`apps/api/tier/runtime`) | 10 files, 190 tests passed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| node-agent targeted set: all 23 listed specs (`workload-token-verifier`, `workload-credential-sync`, `workload-credentials.controller`, `agent-store`, `service-door.security`, `relay.controller`, `directory.controller`, `directory.service`, `node-state.service`, `node-agent.env`, `runtime-audit-store`, `runtime-audit.service`, `runtime-quota.service`, `runtime-policy.service`, `runtime-transport`, `runtime.service`, `boot/plug-and-play`, `boot/gossip-fanout`, `boot/mesh-cluster`, `boot/multihop-relay`, `boot/service-boot`, `boot/mesh-local-only`, `boot/node-door`) via `bun --bun vitest run ...` (`apps/api/tier/node-agent`)                | 23 files, 222 tests passed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Earlier targeted `bun --bun vitest run src/transport/runtime-transport.spec.ts` (`apps/api/tier/node-agent`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | 1 file, 12 tests passed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Earlier targeted 7 boot specs (`plug-and-play`, `gossip-fanout`, `mesh-cluster`, `multihop-relay`, `service-boot`, `mesh-local-only`, `node-door`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | 7 files, 41 tests passed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `bun --bun vitest run src/modules/provisioning/services-tier-provisioner/services-tier-provisioner.service.spec.ts` (`apps/api/tier/orchestrator`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | 1 file, 45 tests passed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `bun --bun vitest run src/agent-container.spec.ts` (`packages/node/agent-container`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | 1 file, 42 tests passed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `bun --bun vitest run src/global-migrations.spec.ts` (`packages/schema`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | 1 file, 4 tests passed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `bun check --no-script <owned changed files>` (repo root)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | **Exit 1, 87 errors in 49 files** — pre-existing workspace type-resolution failures (`TS2307` missing built dist/types for `@deployer/mesh-client`, `@deployer/mesh-router`, `@deployer/effect-unix`, `@deployer/mesh-server`, `@deployer/node-agent-container`, etc., plus pre-existing shared `apps/api/shared` env/auth errors). Our owned files show only `TS2307` unresolved-module errors; no real type errors introduced. Missing built workspace packages are an environment limitation, not hidden. |
| `bun x prettier --write <7 touched node-agent files + this doc>` / `--check`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | PASS (only touched files formatted)                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

No tests failed; no test was weakened. Boot specs were adapted only to register replicas over the
local service socket (`agentLink(agent.transport.localSocketPath)` / `app.get(MeshTransportService)
.localSocketPath`) instead of the peer door, matching the new production local-door-only guard.

## Files changed (F01-owned)

### Modified

- `apps/api/tier/node-agent/package.json`
- `apps/api/tier/node-agent/src/config/node-agent.env.spec.ts`
- `apps/api/tier/node-agent/src/local/agent-store/agent-store.ts` (+ `.spec.ts`)
- `apps/api/tier/node-agent/src/modules/mesh/controllers/directory.controller.ts` (+ `.spec.ts`)
- `apps/api/tier/node-agent/src/modules/mesh/controllers/relay.controller.ts` (+ `.spec.ts`)
- `apps/api/tier/node-agent/src/modules/mesh/services/directory/directory.service.ts` (+ `.spec.ts`)
- `apps/api/tier/node-agent/src/modules/node/services/node-state/node-state.service.ts` (+ `.spec.ts`)
- `apps/api/tier/node-agent/src/modules/runtime/runtime.module.ts`
- `apps/api/tier/node-agent/src/modules/runtime/services/workload-token-verifier.service.ts` (+ `.spec.ts`)
- `apps/api/tier/node-agent/src/transport/mesh-transport.service.ts`
- `apps/api/tier/node-agent/src/transport/runtime-transport.module.ts`
- `apps/api/tier/node-agent/src/transport/runtime-transport.spec.ts`
- `apps/api/tier/node-agent/src/transport/service-door.ts`
- `apps/api/tier/node-agent/src/boot/plug-and-play.spec.ts`
- `apps/api/tier/node-agent/src/boot/gossip-fanout.spec.ts`
- `apps/api/tier/node-agent/src/boot/mesh-cluster.spec.ts`
- `apps/api/tier/node-agent/src/boot/multihop-relay.spec.ts`
- `apps/api/tier/node-agent/src/boot/service-boot.spec.ts`
- `apps/api/tier/runtime/src/modules/deployment/services/deployment-execution-workflow/deployment-execution-workflow.service.ts` (+ `.spec.ts`)
- `apps/api/tier/runtime/src/modules/deployment/services/workload-token/workload-token.ts` (+ `.spec.ts`)
- `apps/api/tier/runtime/src/modules/runners/base/mount-guard/mount-source.guard.ts` (+ `.spec.ts`)
- `apps/api/tier/runtime/src/modules/runners/compose/compose-runtime-runner.service.ts` (+ `.spec.ts`)
- `apps/api/tier/runtime/src/modules/runners/compose/local-compose-realizer.ts`
- `apps/api/tier/runtime/src/modules/runners/docker/docker-runtime-runner.service.ts` (+ `.spec.ts`)
- `apps/api/tier/runtime/src/modules/runners/swarm/swarm-runtime-runner.service.ts` (+ `.spec.ts`)
- `apps/api/tier/runtime/src/modules/runners/kubernetes/kubernetes-runtime-runner/kubernetes-runtime-runner.service.ts`
- `apps/api/tier/runtime/src/modules/runners/nomad/nomad-runtime-runner/nomad-runtime-runner.service.ts`
- `apps/api/tier/orchestrator/src/modules/provisioning/services-tier-provisioner/services-tier-provisioner.service.ts` (+ `.spec.ts`)
- `packages/node/agent-container/src/agent-container.ts` (+ `.spec.ts`)
- `packages/effect/unix/src/index.ts`
- `packages/effect/unix/src/unix-transport.service.ts`
- `packages/effect/unix/src/http/error-response.ts`
- `packages/effect/unix/src/testing/test-socket.ts`

### New

- `apps/api/tier/node-agent/src/local/runtime-audit-store/runtime-audit-store.ts` (+ `.spec.ts`)
- `apps/api/tier/node-agent/src/modules/node/services/node-state/node-state-public.ts`
- `apps/api/tier/node-agent/src/modules/runtime/controllers/workload-credentials.controller.ts` (+ `.spec.ts`)
- `apps/api/tier/node-agent/src/modules/runtime/rules/runtime-audit/runtime-audit.ts`
- `apps/api/tier/node-agent/src/modules/runtime/services/runtime-audit.service.ts` (+ `.spec.ts`)
- `apps/api/tier/node-agent/src/modules/runtime/services/runtime-policy.service.ts` (+ `.spec.ts`)
- `apps/api/tier/node-agent/src/modules/runtime/services/runtime-quota.service.ts` (+ `.spec.ts`)
- `apps/api/tier/node-agent/src/modules/runtime/services/workload-credential-sync.service.ts` (+ `.spec.ts`)
- `apps/api/tier/node-agent/src/modules/runtime/services/workload-credentials.contract.ts`
- `apps/api/tier/node-agent/src/transport/control-plane.guard.ts`
- `apps/api/tier/node-agent/src/transport/service-door.security.ts` (+ `.spec.ts`)
- `apps/api/tier/runtime/src/modules/deployment/services/workload-token/workload-token.errors.ts`
- `apps/api/tier/runtime/src/modules/deployment/services/workload-token/workload-token.gateway.ts` (+ `.spec.ts`)
- `apps/api/tier/runtime/src/modules/deployment/services/workload-token/workload-token.policy.ts`
- `apps/api/tier/runtime/src/modules/deployment/services/workload-token/workload-token.repository.ts`
- `apps/api/tier/runtime/src/modules/deployment/services/workload-token/workload-token.service.ts` (+ `.spec.ts`)
- `apps/api/tier/runtime/src/modules/runners/base/workload-runtime.guard.ts`
- `packages/effect/unix/src/audit/audit.errors.ts`
- `packages/effect/unix/src/audit/unix-audit.ts`
- `packages/effect/unix/src/policy/unix-policy.ts`
- `packages/effect/unix/src/rate-limit/rate-limit.errors.ts`
- `packages/effect/unix/src/rate-limit/unix-rate-limiter.ts`
- `packages/effect/unix/src/unix-transport.governance.spec.ts`
- `packages/schema/migrations/global/20261216000000_0239_workload_credentials/migration.sql`
- `packages/schema/src/global/runtime/workload-token.ts`
- `docs/feature-wave/F01-integration.md` (this file)

### Excluded shared files NOT edited by F01

- `packages/schema/src/global/runtime/index.ts` (barrel snippet above)
- `packages/schema/src/ownership/table-ownership.ts` (ownership snippet above; note other bundles
  edited their own table entries in this file)
- Any contract package / contract barrel (`packages/contracts/**` untouched)
- `apps/api/tier/orchestrator/src/main.ts`
- `apps/api/shared/**` (access audit, local DB, auth, node-state, mesh client consumers)
- `packages/platform-supervisors/src/node-agent/node-agent-swarm-spec.ts`
- `infra/**`, compose files
- `apps/dashboard/**`
- root `package.json`, `bun.lock`, `turbo.json`
- `docs/**` other than this file
- Unrelated dirty/untracked files from F03/F04/other managers (certificates/TLS, fleet task
  history/events/image scans, preview policy, etc.)

## Commit plan (no commits made)

1. **Schema + credential core**: slot 0239 migration + `workload-token.ts` (+ primary barrel and
   ownership lines), runtime `workload-token/**`, workflow injection, node-agent `agent-store`
   projection + verifier + sync controller/service/contract + `runtime.module.ts`, transport
   module wiring + runtime transport spec.
2. **Governance transport**: `packages/effect/unix` audit/policy/rate-limit ports + pipeline +
   governance spec, node-agent `runtime-audit-store/**`, runtime audit rules/services + quota +
   policy + specs.
3. **Security/provisioning**: service door metadata/assertion, relay/directory guards, node state
   public projection, mount guard, workload runtime guard, runner changes, orchestrator
   provisioner, agent-container runtime provisioning, boot spec adaptations.
4. **Docs + primary integration**: F01 integration doc + primary-applied shared snippets
   (lockfile/compose/launchers/access audit/projection/validation/audit surface).
