# G05 integration — Identity lifecycle, governance, provisioning & SDK release

Bundle **G05** of the G-wave roadmap (`docs/feature-wave/G00-roadmap.md`): multi-node workload credentials +
renewal/token-file + operator rotate/revoke/audit/UI; peer workload auth + own access-log query; runtime governance
control plane (quotas, audit verify/export/checkpoints/retention, dashboard); provisioning matrix + hardening
(Compose/K8s/Nomad, Helm/installer, socket ownership, workload hardening); SDK 1.0 release + Python/Go SDKs +
registry-generated protocol/vectors + real-agent conformance + docs/examples/CLI.

Worktree: `/Users/mathis/.local/share/opencode/worktree/gwave`, branch `gwave`, HEAD `c34e7c23c` (includes F01–F10 and
completed concurrent G01/G02/G03/G04/G06/G07/G08/G09/G10 work). Nothing committed or pushed. G05 feature files were
initially created without editing G04-owned runtime-app/protocol/SDK shared files; after G04 completed, all shared-edge
wiring below was applied in place (see “Post-G04 wiring applied”). Schema barrels/ownership were applied by primary.

## Status

- **Wired/done**: all five G05 feature implementations, migrations 0288–0291, runtime-app peer/access-log protocol
  registration + regenerated artifacts/vectors/fake-agent, runtime-tier/BFF/node-agent runtime-app module wiring,
  deployment token-file/multi-node flow, runner token-mount compatibility, runtime-sdk 1.0 publish hardening + G05 SDK
  procedures, docs/examples/CLI/MCP. No commits or pushes.
- **Remaining primary follow-ups**: BFF OpenAPI snapshot regeneration, root lockfile `bun install`, runtime-sdk dist
  build/import smoke (`--require-dist`), Helm/kubectl/nomad/go live tooling absence, optional production node-placement
  resolver. See “Post-G04 wiring applied” + “Remaining primary follow-ups”.

## Slots and tables claimed

- **0288** `packages/schema/migrations/global/20261216004900_0288_workload_credential_lifecycle/migration.sql`
    - `workload_credentials` additive columns: `target_node_ids jsonb NOT NULL` (backfilled from `node_id`, trigger for
      legacy inserts, non-empty CHECK), `environment_id`, `renewed_at`, `rotation_reason`, `revoked_by`,
      `revoke_reason`, `audit_request_id`; org/deployment + GIN target-node indexes.
    - `workload_credential_events` (`issued|rotated|renewed|revoked|synced|sync_failed`, actor/reason/generation/
      metadata/audit_request_id/occurred_at; credential+occurred and org+occurred indexes).
    - `workload_credential_node_syncs` (credential/node/target_node, status `synced|failed|pending`, generation,
      synced_at, error, attempt, unique `(credential_id, node_id)`, org/status index).
- **0289** `packages/schema/migrations/global/20261216005000_0289_runtime_app_peer_auth/migration.sql`
    - `runtime_app_peer_grants` (tenant/project/environment nullable, source/target service, allowed_scopes,
      allowed_audiences default `["peer"]`, status `active|revoked`, enabled, expires_at, created_by, reason,
      revision, timestamps; partial unique active pair with COALESCE environment; source<>target and jsonb CHECKs).
    - `runtime_app_peer_keys` (`key_hash` sha256 of derived material — no plaintext secret; key_id unique, grant FK
      cascade, algorithm `hmac-sha256`, status `active|retired|revoked`, generation, not_before/expires_at, metadata,
      unique grant+generation).
    - `runtime_app_peer_revocations` (grant/key/service/deployment/credential_jti selectors, revoked_at/by/reason;
      unique selector COALESCE index, org/time, grant, jti indexes).
    - `runtime_app_peer_audiences` (grant FK cascade, audience, unique grant+audience).
- **0290** `packages/schema/migrations/global/20261216005100_0290_runtime_governance/migration.sql`
    - `runtime_quota_policies` (scope org/project/environment/service/workload, limits jsonb validated, enabled,
      optimistic revision, timestamps, scope coherence CHECKs/indexes).
    - `runtime_audit_retention_policies` (scope org + optional node/service, max_age_ms/max_events/max_bytes, enabled,
      revision, timestamps, bounds CHECKs).
    - `runtime_audit_checkpoints` metadata mirror (node_id + checkpoint id/head_seq/head_hash/digest/created_at,
      unique node+checkpoint; node SQLite remains authoritative chain).
    - `runtime_audit_exports` metadata mirror (actor/range/event_count/content_hash, never export body).
    - Node-agent SQLite append-only step 4 (`user_version` 3→4): `runtime_audit_prune_log`.
- **0291** `packages/schema/migrations/global/20261216005200_0291_deployment_runtime_bindings/migration.sql`
    - `deployment_runtime_bindings` (deployment/service/org/workload, node_id, socket_path, volume_name, uid, gid,
      token_path default `/run/deployer-runtime/token`, token_mode CHECK, status `pending|bound|refused|failed`,
      refusal_code/reason, revision optimistic, timestamps, uniqueness/indexes).
- **0292 intentionally unused** (no DB/migration needed): SDK 1.0 release/docs/SDKs/conformance add no schema.

### Ownership / barrel entries (primary applies — NOT edited by G05)

`packages/schema/src/global/runtime/index.ts`:

```ts
export * from './workload-credential-lifecycle'
export * from './runtime-app-peer'
export * from './runtime-governance'
export * from './deployment-runtime-binding'
```

`packages/schema/src/service/runtime/index.ts` (new tables symbol exports):

```ts
export {
    workloadCredentialEvents,
    workloadCredentialNodeSyncs,
} from '../../global/runtime/workload-credential-lifecycle'
export {
    runtimeAppPeerAudiences,
    runtimeAppPeerGrants,
    runtimeAppPeerKeys,
    runtimeAppPeerRevocations,
} from '../../global/runtime/runtime-app-peer'
export {
    runtimeAuditCheckpoints,
    runtimeAuditExports,
    runtimeAuditRetentionPolicies,
    runtimeQuotaPolicies,
} from '../../global/runtime/runtime-governance'
export { deploymentRuntimeBindings } from '../../global/runtime/deployment-runtime-binding'
```

`packages/schema/src/ownership/table-ownership.ts` `TABLE_OWNERSHIP`:

```ts
workload_credential_events: 'runtime',
workload_credential_node_syncs: 'runtime',
runtime_app_peer_grants: 'runtime',
runtime_app_peer_keys: 'runtime',
runtime_app_peer_revocations: 'runtime',
runtime_app_peer_audiences: 'runtime',
runtime_quota_policies: 'runtime',
runtime_audit_retention_policies: 'runtime',
runtime_audit_checkpoints: 'runtime',
runtime_audit_exports: 'runtime',
deployment_runtime_bindings: 'runtime',
```

Note: BFF operator routes write `workload_credentials`/peer grant/key/revocation tables directly via
`DatabasePort`; existing registry is single-writer, so add `SHARED_TABLES` reader/writer entries or route BFF writes
through runtime-tier if primary wants strict ownership. Feature-owned tests pass regardless.

## Shared-file snippets (primary applies after G04)

### 1. Runtime-app contracts F2 exports + protocol registry

`packages/contracts/runtime-app/index.ts` append:

```ts
export * from './modules/access-log'
export * from './modules/peer'
```

`packages/contracts/runtime-app/modules/meta/protocol.ts`:

```ts
import { ACCESS_LOG_PROCEDURE_REGISTRY_ADDITIONS } from '../access-log/registry'
import { PEER_PROCEDURE_REGISTRY_ADDITIONS } from '../peer/registry'

// runtimeFeatureSchema enum add:
'auth'
'access_log'
// RuntimeProcedureFeature Extract<> add: 'auth' | 'access_log'
// RUNTIME_SERVED_FEATURES add: 'auth', 'access_log'
// RUNTIME_SCOPE_CATALOGUE add: 'auth.peer', 'auth.verify', 'access_log.read'
// runtimeProcedureRegistry append before closing ] as const satisfies:
...PEER_PROCEDURE_REGISTRY_ADDITIONS,
...ACCESS_LOG_PROCEDURE_REGISTRY_ADDITIONS,
```

Registry entries: `auth.peerAssertion` POST `/v1/auth/peer-assertion` feature `auth` scope `auth.peer` servedBy
`agent` mutation; `auth.peerVerify` POST `/v1/auth/peer/verify` feature `auth` scope `auth.verify` servedBy `agent`
mutation; `accessLog.query` GET `/v1/access-log` feature `access_log` scope `access_log.read` servedBy `agent`.

Node-agent runtime domain contract routes: add `runtimePeerDomainAssertionContract`, `runtimePeerDomainVerifyContract`
and `runtimeDomainAppAccessLogContract` (locate in `packages/contracts/runtime-app/modules/peer/index.ts` /
`access-log/index.ts` and `runtime-app.*` controllers; domain routes `POST /app/v1/runtime/peer/assertion`,
`POST /app/v1/runtime/peer/verify`, `GET /app/v1/runtime/access-log`, delegated audience `runtime`, scope `identity`).
Wire them into `runtimeDomainAppContract` router in `modules/domain/index.ts` if the controllers' `@Implement`
targets require shared contract composition (check exact export names in the new contract files).

### 2. Runtime-tier runtime-app module registration

`apps/api/tier/runtime/src/modules/runtime-app/runtime-app.module.ts`:

```ts
import {
    RUNTIME_APP_ACCESS_LOG_CONTROLLERS,
    RUNTIME_APP_ACCESS_LOG_PROVIDERS,
} from './runtime-app.access-log.providers'
import {
    RUNTIME_APP_PEER_CONTROLLERS,
    RUNTIME_APP_PEER_PROVIDERS,
} from './runtime-app.peer.providers'
// controllers: [..., ...RUNTIME_APP_PEER_CONTROLLERS, ...RUNTIME_APP_ACCESS_LOG_CONTROLLERS]
// providers: [..., ...RUNTIME_APP_PEER_PROVIDERS, ...RUNTIME_APP_ACCESS_LOG_PROVIDERS]
```

Ensure peer provider requirements (`PlatformSecret` etc.) are satisfied by existing imports/context.

`apps/api/tier/runtime/src/app.module.ts`:

```ts
import { RuntimeAppGovernanceModule } from './modules/runtime-app/runtime-app-governance.module'
// imports: [..., RuntimeAppGovernanceModule]
```

### 3. Runtime-tier governance contracts registration

`packages/contracts/runtime/index.ts` already has G05 F3 additions in the worktree:
`export * from './modules/runtime-app/governance'`, `runtimeGovernance` + `quotaPolicyResolution` router entries.
Check `contract-surface.spec.ts` includes them (F3 added the spec entries per worker report).

### 4. BFF contract + module registration

`packages/contracts/bff/modules/runtime-app/index.ts` add imports/router entries for peer + workload credentials (and
optionally governance):

```ts
import { runtimeAppPeerContract } from './peer'
import { runtimeAppWorkloadCredentialsContract } from './workload-credentials'
export * from './peer'
export * from './workload-credentials'

// runtimeAppContract router add:
peer: runtimeAppPeerContract,
workloadCredentials: runtimeAppWorkloadCredentialsContract,
```

`packages/contracts/bff/index.ts` already has `runtimeAppGovernance` import/type/mount/export added by F3 in the
worktree (keep). `packages/contracts/bff/package.json` add explicit subpath exports if needed (wildcard `./*`
resolves today):

```json
"./modules/runtime-app/peer": {
  "types": "./dist/types/modules/runtime-app/peer.d.ts",
  "import": "./modules/runtime-app/peer.ts",
  "default": "./modules/runtime-app/peer.ts"
},
"./modules/runtime-app/governance": {
  "types": "./dist/types/modules/runtime-app/governance.d.ts",
  "import": "./modules/runtime-app/governance.ts",
  "default": "./modules/runtime-app/governance.ts"
}
```

`packages/contracts/bff/modules/runtime-app/index.ts` also needs governance export only if primary wants
`runtimeApp.governance` nested; currently `bffContract.runtimeAppGovernance` mounts governance separately (keep no
duplicate star export in same file).

`apps/api/tier/bff/src/bff.module.ts`:

```ts
import { RuntimeAppGovernanceModule } from './modules/runtime-app/runtime-app-governance.module'
import { RuntimeAppWorkloadCredentialsModule } from './modules/runtime-app/runtime-app-workload-credentials.module'
// imports: [..., RuntimeAppGovernanceModule, RuntimeAppWorkloadCredentialsModule]
```

BFF peer controller/repository/service need registration in `RuntimeAppModule` (or a new module):

```ts
import { RuntimeAppPeerController } from './controllers/runtime-app-peer.controller'
import { RuntimeAppPeerRepository } from './repositories/runtime-app-peer.repository'
import { RuntimeAppPeerService } from './services/runtime-app-peer.service'
// controllers: [..., RuntimeAppPeerController]
// providers: [..., { provide: RuntimeAppPeerRepository, useClass: RuntimeAppPeerRepository.live }, { provide: RuntimeAppPeerService, useClass: RuntimeAppPeerService.live }]
// exports: [..., RuntimeAppPeerRepository, RuntimeAppPeerService]
```

### 5. Node-agent registration

`apps/api/tier/node-agent/src/modules/runtime/runtime.module.ts`:

```ts
import { RuntimeAccessLogController } from './controllers/runtime-access-log.controller'
import { RuntimePeerController } from './controllers/runtime-peer.controller'
// controllers: [RuntimeController, WorkloadCredentialsController, RuntimePeerController, RuntimeAccessLogController]
// providers: [..., RuntimeController, RuntimePeerController, RuntimeAccessLogController]
// exports: [RuntimeService, RuntimeController, RuntimePeerController, RuntimeAccessLogController, WorkloadCredentialSync]
```

`apps/api/tier/node-agent/src/transport/runtime-transport.module.ts`:

```ts
import { runtimeAccessLogContract, runtimePeerContract } from '@deployer/runtime-app-contracts'
import { RuntimeAccessLogController } from '../modules/runtime/controllers/runtime-access-log.controller'
import { RuntimePeerController } from '../modules/runtime/controllers/runtime-peer.controller'
import { RuntimeAccessLogService } from '../modules/runtime/services/runtime-access-log.service'
import { RuntimeGovernanceGateway } from '../modules/runtime/services/runtime-governance-gateway.service'
import { RuntimeGovernanceScheduler } from '../modules/runtime/services/runtime-governance.scheduler'
import { RuntimePeerGateway } from '../modules/runtime/services/runtime-peer-gateway.service'
import { RuntimePeerService } from '../modules/runtime/services/runtime-peer.service'
import { RuntimeQuotaPolicyService } from '../modules/runtime/services/runtime-quota-policy.service'

// runtimeAppContract router add:
peer: runtimePeerContract,
accessLog: runtimeAccessLogContract,

// providers:
{ provide: RuntimeGovernanceGateway, useClass: RuntimeGovernanceGateway.live },
{ provide: RuntimeQuotaPolicyService, useClass: RuntimeQuotaPolicyService.live },
{ provide: RuntimePeerGateway, useFactory: () => new RuntimePeerGateway.live() },
{ provide: RuntimePeerService, useFactory: () => new RuntimePeerService.live() },
{ provide: RuntimeAccessLogService, useFactory: () => new RuntimeAccessLogService.live() },
{
  provide: RuntimeQuotaService,
  inject: [RuntimeGovernanceStore, RuntimeUsageMeter, RuntimeDomainGateway, NodeState, RuntimeQuotaPolicyService],
  useFactory: (store, meter, gateway, nodeState, policies) => {
    const quota = new RuntimeQuotaService.live(store, { resolveConfig: (input) => policies.resolveConfig(input) })
    return meterRuntimeQuota(quota, meter, { gateway, nodeState })
  },
},
{
  provide: RuntimeGovernanceScheduler,
  useFactory: () => new RuntimeGovernanceScheduler.live(resolveRuntimeGovernanceSchedule(process.env)),
},
serviceLifecycle(RuntimeGovernanceScheduler),

// RUNTIME_ROUTER useFactory add peerController + accessLogController args/inject and router:
peer: { assertion: peerController.peerAssertion(), verify: peerController.peerVerify() },
accessLog: { query: accessLogController.query() },
```

The node-agent admin audit controller is already registered in `mesh.module.ts` (F3 additive). Note F4/F1 changed
workload-token verifier/sync are already integrated.

### 6. Schema/service/Runtime client wiring

- `packages/schema` barrels/ownership per "Ownership / barrel entries" above; rebuild `@deployer/schema`.
- Node-agent `runtime-transport.module.ts` protocol OpenAPI/Fake-agent: regenerate after protocol registry snippet.
- BFF `runtimeApp` router and OpenAPI snapshot regeneration after BFF contract snippet + `generate-openapi.ts`.
- Dashboard is pure `.ts` models only (`workload-credentials.model.ts`, `governance.model.ts`, `access-log.model.ts`
    - specs); no JSX/nav/route/allowlist changes. Primary may add panels/settings routing.
- `apps/api/tier/runtime/src/modules/deployment/services/deployment-execution-workflow/deployment-execution-workflow.service.ts`
  (do not edit in G05-owned worker; apply primary):

```ts
import { createDeploymentWorkloadCredentialLifecycleService } from '../workload-token/workload-credential-lifecycle.service'
import {
    WorkloadTokenFileService,
    planWorkloadTokenFileDelivery,
    workloadTokenHostDirectory,
} from '../workload-token/workload-token-file.service'

const issued = await this.workloadCredentialLifecycleService.issueForDeployment(
    {
        serviceId: identity.serviceId,
        deploymentId: identity.deploymentId,
        projectId: identity.projectId,
        environment: identity.environment ?? '',
        environmentId: identity.environmentId,
        // explicit targetNodeIds from placement/selector/swarm node; typed refusal if empty/unresolved
    }
)
const tokenDir = workloadTokenHostDirectory({
    baseDir: '/var/lib/deployer/runtime-tokens',
    deploymentId: identity.deploymentId,
    serviceId: identity.serviceId,
})
await new WorkloadTokenFileService({ path: `${tokenDir}/token` }).write({
    token: issued.token,
    generation: issued.credential.generation,
    rotatePrevious: true,
    uid,
    gid,
})
const delivery = planWorkloadTokenFileDelivery({
    sourceDir: tokenDir,
    uid,
    gid,
})
const environmentVariables = {
    ...(runtimeEnvironmentVariables ?? {}),
    ...delivery.env,
    DEPLOYER_RUNTIME_SOCKET: NODE_AGENT_RUNTIME_SOCKET,
    DEPLOYER_PLATFORM: 'deployer',
    DEPLOYER_RUNTIME_PROTOCOL: '1',
    DEPLOYER_SERVICE_ID: identity.serviceId,
    DEPLOYER_PROJECT_ID: identity.projectId ?? '',
    DEPLOYER_ENVIRONMENT: identity.environment ?? '',
}
// mounts add: { type: 'bind', source: delivery.mount.source, target: delivery.mount.target, readOnly: true }
// renewal: lifecycleService.renewCredential(...) + WorkloadTokenFileService.write(...)
```

Multi-node admin socket transport env: `NODE_AGENT_ADMIN_SOCKETS` JSON map (`{ "<nodeId>": "<admin socket path>" }`)
or legacy single `NODE_AGENT_ADMIN_SOCKET` fallback in F1 gateway; BFF/F1 gateway typed sync failure persists
`workload_credential_node_syncs` failed row + `sync_failed` event.

### 7. Runtime SDK 1.0 release (G04-owned `packages/runtime-sdk/**` — primary applies after G04)

- `packages/runtime-sdk/package.json`: remove `"private": true`; add
  `"publishConfig": { "access": "public", "provenance": true }`, `"license": "MIT"` (root package.json license is MIT),
  `repository` (git+https://github.com/n0safe-labs/deployer.git directory packages/runtime-sdk), homepage, bugs;
  replace `catalog:orpc` in deps/peers with pinned concrete `2.0.0-beta.46`; move `@deployer/orpc-utils` and
  `@deployer/runtime-app-contracts` to `devDependencies` (never in published `dependencies`/`peerDependencies`).
- `packages/runtime-sdk/pkg-build.config.ts`: `external: ['@orpc/client', '@orpc/contract', '@orpc/openapi']` (bundle
  `@deployer/runtime-app-contracts` and `@deployer/orpc-utils`).
- Remove private workspace type imports leaking into declarations: `src/fetch.ts` (`FetchLikeCall` from
  `@deployer/orpc-utils`), `src/index.ts` (re-exported `RuntimeLogHistoryCursor`/`RuntimeLogLine` from
  `@deployer/runtime-app-contracts`) — define structural public types locally or generated public file. Verify no
  `dist/**/*.{mjs,d.ts}` references `@deployer/orpc-utils` / `@deployer/runtime-app-contracts`.
- Run `bun --bun scripts/g05/check-runtime-sdk-publish.ts --require-dist` after build; currently fails pre-apply as
  expected (private flag/metadata/private deps/catalog specs/contracts externalized).

### 8. Protocol generator / coverage verification + real-agent conformance

- `scripts/g05/protocol-coverage.ts` + `scripts/g05/check-registry-coverage.ts` verify per-procedure vector coverage
  (>=1 vector + >=1 2xx success vector per registry procedure), OpenAPI operation/2xx response schema coverage,
  JSON Schema manifest sync and fake-agent route probing. Integrate into G04-owned
  `packages/contracts/runtime-protocol/scripts/generate.ts` and `src/drift.ts` per snippets in the F5 worker report:
  call `checkProtocolCoverage({ rootDir, probeAgent })`, write `scripts/g05/protocol-coverage.json`, push drift issues.
- Coverage snapshot before G04 regeneration (61 registry procedures / 121 vectors): `withVector=33`,
  `withSuccessVector=32`, `withOpenApi=35`, `withFakeAgent=35`, `issues=109`; missing per-procedure vectors for
  `discovery.list` (success), `discovery.resolve`, `logs.query`, plus 26 newer G04 procedures (`processes.*`, `jobs.*`,
  `schedules.*`, `events.*`) missing vectors/OpenAPI/fake-agent routes. G05 F2's `auth.peerAssertion`,
  `auth.peerVerify`, `accessLog.query` become registry entries after the snippet in §1, so coverage will also require
  vectors/OpenAPI/fake-agent for them.
- Real node-agent conformance harness: `scripts/g05/runtime-conformance-real.ts` spawns/uses a real node-agent wrapper
  emitting `READY <socket>`, runs existing conformance `--socket`, exits 2 typed `UNAVAILABLE` if spawn/socket/READY
  unavailable; `scripts/g05/node-agent-ready-wrapper.ts` bridges child process env `NODE_AGENT_RUNTIME_SOCKET` and
  prints READY after Unix socket appears. Workflows: `.github/workflows/runtime-conformance-nightly.yml` (needs
  `RUNTIME_AGENT_COMMAND` or `RUNTIME_AGENT_SOCKET`; never fake pass) and `.github/workflows/publish-runtime-sdk.yml`
  (tag `runtime-sdk-v*`/dry_run). Existing `publish-sdk.yml` untouched (BFF SDK only).

## Feature summaries (what is real)

### 1. Multi-node workload credentials + renewal/token-file + operator rotate/revoke/audit/UI (0288)

- Migration 0288 + Drizzle `workload-credential-lifecycle.ts`; token helper `workload-token.ts` additive `nodeIds` →
  sorted `nodes` claim, legacy single `node` preserved when omitted.
- Runtime-tier new `workload-credential-lifecycle.{policy,gateway,repository,service,errors}.ts`: explicit
  target-node resolution (typed `WorkloadCredentialTargetError` if empty/unknown), multi-node admin-socket projection
  push (per-node socket resolver + injectable seam), typed sync failure persisted (`workload_credential_node_syncs`
  failed + `sync_failed` event) raising `WorkloadCredentialSyncError` naming node + admin socket; renewal/refresh with
  incrementing generation + overlap retirement; revoke with reason/actor/request id; tenant-scoped repository listing
  events/syncs.
- Token-file delivery `workload-token-file.service.ts`: writes `/run/deployer-runtime/token` mode 0400 with owner
  uid/gid, retains previous token for rotation overlap, rereads on rotation, returns delivery env/mount plan
  (workflow wiring snippet §6). Existing env-only injection remains until primary applies snippet.
- Node-agent `workload-token-verifier.service.ts` accepts token when local node is in target node set, enforces local
  projection/hash/generation/status/overlap/expiry/revocation; wrong node/revoked/retired typed codes; sync service
  accepts multi-node target credentials only for local node membership and refuses foreign node.
- BFF new module/controller/service/repository/gateway/token helper (`runtime-app-workload-credentials.*`):
  `runtimeApp.workloadCredentials.{list,inspect,rotate,revoke}` (new contract
  `packages/contracts/bff/modules/runtime-app/workload-credentials.ts`), platform admin role required
  (`requireAuth` + `requirePlatformRole(['superAdmin','admin'])`), tenant from `currentOrganizationId()`,
  cross-tenant not-found, audit ledger (`workload_credential_events`) + optional event ids, typed sync failure.
  Dashboard NEW pure model `workload-credentials.model.ts` + spec (list/status/actions/refusals, tokens never shown).
- Tests: migration static, token helper/node-set claims, lifecycle repository/gateway/service (target sync/wrong
  node/rotation overlap/old reject/renewal), token-file real fs mode/reread/rotation, node-agent multi-node verifier +
  sync, BFF authz/rotate/revoke/audit/cross-tenant, dashboard model.

### 2. Peer workload auth + own access-log query (0289)

- Migration 0289 + Drizzle `runtime-app-peer.ts` (grants, keys with `key_hash` only, revocations, audiences).
- New G05-owned contracts `packages/contracts/runtime-app/modules/peer/**` and `modules/access-log/**`; pure signed
  short-lived peer assertion helpers (HMAC-SHA256 derived key material from platform secret ring + key id/generation,
  aud/grant/scope/revocation binding; fail closed forged/wrong-audience/expired/revoked/scopes/identity mismatch;
  no trust headers). Procedures `peer.assertion`, `peer.verify` and `accessLog.query` shapes; registry additions
  exported from `registry.ts`; integration snippets §1.
- Runtime-tier new `runtime-app.peer.{repository,service,controller,providers}.ts` + `runtime-app.access-log.*`:
  grant/key/audience/revocation persistence (Postgres), lazy key provisioning, assertion mint/verify, audit both ends
  in `runtime_app_audit_events`, access-log aggregation scoped by verified workload service/host attribution via
  `ingress_routes`/`service_domain_mappings` ownership, bounded window/cursor, status-class/latency counts, path
  redaction (no query strings/fragments/credential-shaped segments, no client IP/user-agent), 412
  `access_log_source_unconfigured` (dependency `traefik-access-log` + manual path) when source absent, 503 when
  unavailable, 403 invalid/wildcard host not owned, cross-tenant isolated.
- Node-agent new `runtime-peer.controller.ts`, `runtime-access-log.controller.ts`, services/gateway delegating to
  runtime-tier domain app routes (fail-closed, typed unavailable), tests covering forged/wrong-audience/expired/
  revoked reject, delegated call accepted/audit both ends, access-log window/redaction/cursor/cross-tenant.
- BFF new peer grant controller/service/repository/errors (`runtime-app-peer.*`) admin-only tenant-scoped CRUD/revoke
    - audit + cross-tenant tests; contract `packages/contracts/bff/modules/runtime-app/peer.ts`.
- Dashboard NEW pure model `access-log.model.ts` + spec. Tests pass (14 files/55 tests across contracts/schema/
  runtime/node-agent/BFF/dashboard).

### 3. Runtime governance control plane: quotas + audit verify/export/checkpoints/retention + dashboard (0290)

- Migration 0290 + Drizzle `runtime-governance.ts`; Node-agent SQLite append-only step 4 `runtime_audit_prune_log`.
- Node-agent:
    - Quota policy sync/consume: `runtime-quota-policy.service.ts` caches effective policy by workload key with
      revision/TTL; `RuntimeQuotaService` accepts `resolveConfig` per workload (replaces static defaults when policy
      active, visible `default_fallback` source); typed store failure behavior preserved; concurrency/lease tests.
    - Audit chain: `runtime-audit.ts` verifier supports legacy unpruned chains AND checkpoint-anchored pruned chains
      (`anchor-missing`, `anchor-mismatch` reasons); retention only prunes up to verified checkpoint head, records
      prune log, keeps anchor; export canonical ordered JSONL no trailing newline + SHA-256 content hash; tamper cases
      explicit `ok:false`/`firstBroken`.
    - New admin contract `packages/contracts/node-agent/node/runtime-audit.ts` (verify, checkpoint, export JSONL,
      checkpoints list, retention stats/apply) served by new `runtime-audit-admin.controller.ts` (`door: 'node'` admin
      door only, `requireNodeDoor`, absent from `SERVICE_DOOR_PROCEDURES`, registered in `mesh.module.ts`).
    - New `runtime-governance.scheduler.ts` periodic checkpoints + retention apply (injectable clock/interval,
      lifecycle-bound; snippet §5) and `runtime-governance-gateway.service.ts` for delegated policy resolution.
- Runtime-tier new governance module: `runtime-app-governance.{errors,node-gateway,repository,service,controller,module}.ts`,
  `runtime-app-quota-policy-resolution.controller.ts`; quota policy CRUD with validated limits/revision optimistic
  conflict/scope coherence/tenant scoping; audit verify/export/checkpoint/retention proxy through injected node-agent
  admin socket port (missing socket -> 503 `RUNTIME_GOVERNANCE_DEPENDENCY_UNAVAILABLE` dependency
  `node-agent admin socket` + manual path), metadata mirror persisted in global tables, type `RuntimeAppGovernanceModule`
  registered in `app.module.ts` by snippet §2.
- Contracts: `packages/contracts/runtime/modules/runtime-app/governance.ts` (runtime governance contract + quota
  policy resolution; wired into `packages/contracts/runtime/index.ts` in worktree), BFF
  `packages/contracts/bff/modules/runtime-app/governance.ts` (wired into `packages/contracts/bff/index.ts` in worktree
  as `runtimeAppGovernance`).
- BFF new governance controller/service/client port/module (`runtime-app-governance.*`): admin-only
  (`requireAuth` + `requirePlatformRole(['superAdmin','admin'])`, 403 non-admin), tenant-scoped, proxies to
  runtime-tier governance API (typed 503 when unavailable), optimistic conflicts; register module snippet §4.
- Dashboard NEW pure model `governance.model.ts` + spec (quota policy validation/effective source, verify state,
  checkpoint/retention/export views, honest refusal/unavailable states). Tests: migration static, node-agent audit
  tamper/checkpoint anchor/export ordering+hash/no trailing newline/retention anchored/scheduler/quota policy sync,
  runtime-tier governance service/tenant/conflict/proxy failures, BFF authz/proxy, dashboard.

### 4. Provisioning matrix + hardening (0291)

- Migration 0291 + Drizzle `deployment-runtime-binding.ts`; runtime-tier `DeploymentRuntimeBindingService`
  (`deployment/services/runtime-binding/`) persists node/socket/volume/uid/gid/token path/mode/status/refusal/
  revision; runner injection optional (`RuntimeBindingRecorder`) so existing specs unchanged.
- Shared hardening helper `runners/base/workload-hardening.ts`: CapDrop ALL, no-new-privileges, non-root uid/gid,
  read-only rootfs + tmpfs opt-in, Pids/memory/CPU/ephemeral storage bounds, bounded LogConfig, K8s securityContext/
  NetworkPolicy/PDB, typed FAILED_PRECONDITION when a requested hardening constraint cannot be expressed; applied to
  Docker runner HostConfig/GroupAdd, Swarm runner/realizer, Compose runner/local realizer, K8s manifests/runner, Nomad
  job/runner; G10 schedule job hardening consumption snippet in F4 worker report (not editing G10 files).
- Socket ownership/group alignment: `runners/base/runtime-socket-ownership.ts` + `workload-runtime.guard.ts`
  (root/partial owner refusal, runtime env filtering when door disabled, token-file delivery env fields).
- Compose runner: `DEPLOYER_COMPOSE_MODE` enum validation (`auto|local|swarm`, invalid -> typed RuntimeInvalid naming
  allowed values), runtime door guard + runtime env filter in pod mode, dedicated runtime volume mount in local/swarm,
  hardening spec.
- K8s/Nomad doors: new `kubernetes/runtime-door/kubernetes-runtime-door.ts` + manifest DaemonSet/ConfigMap host-path
  primitives; runtime runner requires explicit `KUBERNETES_RUNTIME_DOOR_HOST_PATH` else typed FAILED_PRECONDITION
  naming `kubernetes runtime socket door` + manual path; Nomad requires `NOMAD_RUNTIME_HOST_VOLUME`/`NOMAD_HOST_VOLUME`
  else typed FAILED_PRECONDITION naming `nomad host volume` + manual path; no silent hardening relaxation.
- Helm chart `infra/kubernetes/helm/deployer-runtime/**`: Chart/values/templates (Deployment, DaemonSet,
  ServiceAccount, Role/RoleBinding, ConfigMap, NetworkPolicy, PDB, securityContext toggle/uid-gid, hostPath runtime
  socket). Helm binary absent → manifest-golden/static template test only (honest, no faked helm lint).
- `infra/docker/compose/docker-compose.prod.yml` runtime env defaults + named runtime volume mount; CLI new
  `apps/cli/src/local/install/install-runtime.ts` + `installer.service.ts` `InstallInput.runtime/runtimeUid/runtimeGid`
    - `install-state.ts` env keys; command option wiring snippet in F4 worker report (install.command.ts not edited).
- Supply-chain gate `packages/docker/src/engine/images/supply-chain/supply-chain.ts`: required cosign missing -> typed
  RuntimeInvalid naming `cosign` + manual path; explicit `warn` allows with warning; `security-scan.schema.ts` comment
  documents behavior.
- Tests: hardening goldens/HostConfig/group_add, compose provisioning/mode refusals, K8s/Nomad fake client doors +
  refusals, Helm static goldens, CLI runtime spec, socket ownership/guard, binding service, supply-chain gate,
  migration static. `helm`/`kubectl`/`nomad` binaries absent (honest). CLI `installer.spec.ts` pre-existing missing
  `@deployer/configurator-protocol` resolution failure unrelated (new spec 4 passed).

### 5. SDK 1.0 release + Python/Go SDKs + protocol coverage/conformance + docs/examples/CLI (0292 unused)

- New `sdks/python/**`: stdlib-only Unix-socket HTTP/SSE client, tokenFile auth, canonical error parsing, vector
  runner, unittest suite (15 passed with Python 3.9.6, `PYTHONPATH=sdks/python python3 -m unittest discover -s
sdks/python/tests`), README/pyproject.
- New `sdks/go/**`: stdlib-only module (Unix socket HTTP, tokenFile auth, canonical errors, SSE reader, vector
  runner, tests). `go` toolchain absent — tests not run (honest).
- New `scripts/g05/**`: `protocol-coverage.ts`/`check-registry-coverage.ts` registry-driven per-procedure coverage
  verifier; `check-runtime-sdk-publish.ts` publishability/pack declaration scanner; `runtime-conformance-real.ts` +
  `node-agent-ready-wrapper.ts` real-agent Unix-socket harness emitting READY, exit 2 typed unavailable if absent;
  fixture tests 12 passed; spec config `scripts/g05/vitest.config.mts`.
- New examples `examples/runtime-sdk/{quickstart,express,bun,peer-discovery}` (+ quickstart fake-agent check passed,
  Bun syntax check passed for all; express requires consumer express).
- Docs new `apps/doc/content/docs/guides/{runtime-protocol,runtime-sdk,runtime-sdk-python,runtime-sdk-go,
runtime-conformance}.mdx`; BFF `guides/sdk.mdx` retitled; `cli.mdx`/`mcp.mdx`/`meta.json` updated.
- CLI new `apps/cli/src/commands/runtime/**` debug command module (`cli.module.ts` registered) + client spec 5 passed;
  MCP new `apps/mcp/src/tools/runtime.ts` tools + config socket/token env (`tools/index.ts` registered) + tests 11
  passed; typed unavailable/exit 2 when socket/token missing.
- `samples/api-sample` adds `GET /health` via new `HealthModule` (`app.module.ts` import) + health test (not runnable
  here due missing built `@nestjs/*` dist; workspace package build limitation, no installs/builds run).
- New workflows `.github/workflows/publish-runtime-sdk.yml` and `.github/workflows/runtime-conformance-nightly.yml`
  (not run). Existing `publish-sdk.yml` untouched.

## Typed refusals / external dependencies / degraded paths

- **F1**: typed target-node missing/empty, sync unavailable (node + admin socket), lifecycle not-found/conflict,
  mint/identity/token-file errors; BFF 401/403 non-admin, cross-tenant not-found, unavailable/sync errors;
  node-agent wrong-node/revoked/retired/expired/malformed-nodes/sync refusal. `NODE_AGENT_ADMIN_SOCKETS` per-node
  admin socket map or legacy single socket; no fake token-file success.
- **F2**: peer auth 401 malformed/signature/key/expiry/issuer/ttl, 403 wrong-audience/source-target/grant/
  identity/scope/assertion-revoked, 503 platform-secret/key/store unavailable; access-log 403 invalid_host/
  host_not_owned, 412 `access_log_source_unconfigured` (dependency `traefik-access-log` + manual path) /
  cursor_expired, 400 invalid_cursor/invalid_window, 503 access_log_unavailable (dependency+manual path, retryable).
- **F3**: non-admin 403 FORBIDDEN; node-agent admin socket unavailable 503
  `RUNTIME_GOVERNANCE_DEPENDENCY_UNAVAILABLE` dependency `node-agent admin socket` + manual path; BFF proxy
  unavailable 503 dependency `runtime governance API`; preconditions 412 stored_policy_invalid/export_hash_mismatch/
  export_trailing_newline/node_id_mismatch/retention_policy_missing/chain_invalid; optimistic 409 conflict; audit
  tamper explicit ok:false/firstBroken; retention refuses without verified anchor; legacy unpruned verify preserved.
- **F4**: Compose invalid mode typed RuntimeInvalid naming allowed modes; root/partial socket ownership refusal;
  hardening unsupported constraints typed FAILED_PRECONDITION; K8s missing `KUBERNETES_RUNTIME_DOOR_HOST_PATH` /
  Nomad missing `NOMAD_RUNTIME_HOST_VOLUME` typed FAILED_PRECONDITION naming dependency + manual path; cosign required
  missing typed RuntimeInvalid naming `cosign` + manual path; Helm/kubectl/nomad binaries absent (static goldens
  only, no faked lint).
- **F5**: real-agent conformance exits 2 typed `UNAVAILABLE [reason]` if command/socket/spawn/READY unavailable,
  never fake pass; SDK publish check fails honestly while private/metadata/private-deps remain; Go tests unrun (`go`
  absent); Python tests run; Helm absent.
- **External deps absent**: `helm`/`kubectl`/`nomad`/`go` binaries; Python present; Docker/K8s/Nomad APIs faked in
  tests; no live Postgres migration applied (static migration + Drizzle metadata/SQL specs only, per G01–G10 precedent).

## Validation actually run (targeted; no tsc/build/lint/install/root-wide)

Worker runs (all from worktree, `~/.bun/bin/bun`):

- F1: schema migration+global 2 files/9 passed; runtime workload-token 6 files/42 passed; node-agent verifier/sync
  multi-node 4 files/27 passed; BFF credentials+existing runtime-app 5 files/36 passed; dashboard model 1 file/7
  passed. Existing dashboard `model.spec.ts` fails on pre-existing concurrent G04 scope drift (unrelated).
- F2: contracts/runtime-app 2 files/12 passed; schema 2 files/10 passed; runtime tier 4 files/14 passed; node-agent 2
  files/7 passed; BFF 3 files/10 passed; dashboard 1 file/2 passed (total 14 files/55 passed).
- F3: schema migration+global 2 files/8 passed; node-agent 7 files/70 passed (earlier 8 files/81 incl boot);
  runtime-tier governance+authz 2 files/15 passed; BFF governance+authz+existing 4 files/27 passed; dashboard 1
  file/10 passed. Pre-existing baseline contract-surface/http-surface failures noted (missing concurrent G02/G04
  procedures / extra G05 routes until snippets applied).
- F4: runtime targeted 18 files/178 passed; CLI runtime 1 file/4 passed; schema migration 1 file/5 passed; docker
  supply-chain 1 file/7 passed. `helm`/`kubectl`/`nomad` absent; CLI installer pre-existing resolution failure noted.
- F5: conformance-real spec 12 passed; CLI runtime spec 5 passed; MCP runtime+config 11 passed; Python unittest 15
  passed; quickstart fake-agent check passed; registry coverage script exit 1 (gaps listed above); SDK publish check
  exit 1 expected pre-G04; Bun syntax check examples/CLI passed. Go tests written but not run (`go` absent).
- Formatting: touched TS/YAML formatted with targeted `bun x prettier --write`; SQL migrations and Helm Go-template
  YAML left unformatted (parser limitation), noted.

## Blockers / primary follow-ups

1. Apply snippets: schema barrels/ownership/service barrel; runtime-app F2 exports + protocol registry registry
   additions/features/scopes; runtime-tier `runtime-app.module.ts` peer/access-log providers + new
   `RuntimeAppGovernanceModule` in `runtime/app.module.ts`; BFF contract index exports + `bff.module.ts` governance/
   workload-credentials modules + BFF peer controller registration; node-agent `runtime.module.ts` peer/access-log
   controllers + `runtime-transport.module.ts` router/providers/quota policy/scheduler; deployment workflow
   token-file/multi-node wiring.
2. G04-owned runtime-sdk 1.0 metadata/pkg-build/catalog/private-type fixes (snippet §7) and runtime-protocol
   generator/drift coverage integration (§8), then regenerate OpenAPI/JSON Schema/vectors/fake-agent/SDK API docs and
   close per-procedure coverage gaps (G04 new procedures + G05 F2 procedures). Verify `check-registry-coverage.ts`
   exit 0 and `check-runtime-sdk-publish.ts --require-dist` after build.
3. Rebuild `@deployer/schema`, contracts packages before final type-check (`bun check --no-script` scoped), because
   stale ignored dist artifacts hide new exports; run primary OpenAPI snapshot/allowlist regeneration.
4. No live Postgres migration applied; 0288–0291 verified statically + Drizzle metadata + SQL specs. Node SQLite
   migration step 4 tested via store specs.
5. `helm`/`kubectl`/`nomad`/`go` binary absence honest; Helm chart validated with static template checks only; Go
   SDK tests unexecuted; CLI `installer.spec.ts` pre-existing missing configurator-protocol resolution unrelated.
6. CLI `install.command.ts` option flag wiring snippet (F4 worker report) not applied (outside explicit installer dir
   exception); dashboard panels/nav remain primary product wiring (pure models only).
7. No commits/pushes by any worker/manager.

## Commit plan

None from workers/manager (per G-wave rules, primary integrates and commits). Suggested grouping:

1. **Schema migrations** → `packages/schema/migrations/global/20261216004900_0288_*/**`,
   `20261216005000_0289_*/**`, `20261216005100_0290_*/**`, `20261216005200_0291_*/**`,
   `packages/schema/src/global/runtime/{workload-credential-lifecycle*,runtime-app-peer*,runtime-governance*,
deployment-runtime-binding*}`, barrels/ownership → `feat(runtime): add G05 credential, peer, governance and
runtime-binding schema`.
2. **Contracts / protocol / SDK** → `packages/contracts/runtime-app/modules/{peer,access-log}/**`,
   `packages/contracts/bff/modules/runtime-app/{workload-credentials,peer,governance}.ts`,
   `packages/contracts/node-agent/node/{workload-credential-lifecycle,runtime-audit}.ts`,
   `packages/contracts/runtime/modules/runtime-app/governance.ts`, `scripts/g05/**`, `sdks/**`,
   `examples/runtime-sdk/**`, `packages/runtime-sdk/**` (post-G04) → `feat(runtime): add G05 peer, governance and
SDK release contracts/SDKs`.
3. **Runtime tier** → `apps/api/tier/runtime/src/modules/deployment/services/{workload-token/*,
runtime-binding/*}`, `runners/**`, `modules/runtime-app/runtime-app.{peer,access-log,governance}*`,
   `deployment/builders/image-supply-chain/**`, `packages/docker/src/engine/images/supply-chain/supply-chain.ts`
   → `feat(runtime): add G05 credential lifecycle, governance and provisioning hardening`.
4. **Node-agent** → `apps/api/tier/node-agent/src/**` (audit store/rules/admin controller, quota policy/scheduler,
   peer/access-log controllers/services, verifier/sync, mesh.module.ts) → `feat(runtime): add G05 node-agent audit,
governance, peer and access-log procedures`.
5. **BFF** → `apps/api/tier/bff/src/modules/runtime-app/**`, `contracts/bff/{index.ts,package.json}`, dashboard pure
   models → `feat(runtime): add G05 workload credential, peer grant and governance operator APIs/models`.
6. **Infra/CLI/docs/workflows** → `infra/kubernetes/helm/deployer-runtime/**`,
   `infra/docker/compose/docker-compose.prod.yml`, `apps/cli/src/local/install/**`,
   `apps/cli/src/commands/runtime/**`, `apps/mcp/src/tools/runtime.ts`, `apps/doc/content/docs/guides/**`,
   `samples/api-sample/**`, `.github/workflows/{publish-runtime-sdk,runtime-conformance-nightly}.yml`,
   `docs/feature-wave/G05-integration.md` → `feat(runtime): add G05 provisioning matrix, docs, CLI/MCP and release
workflows`.

---

## Post-G04 wiring applied (2026-12-16)

After G04 completed, G05 applied its shared-edge wiring directly (no commits/pushes):

- **Contracts/protocol** (`packages/contracts/runtime-app/index.ts`, `modules/meta/protocol.ts`,
  `modules/domain/index.ts`, `modules/peer/peer.spec.ts`, `modules/access-log/access-log.spec.ts`):
  exported `modules/access-log` + `modules/peer`; added features `auth`/`access_log`, scopes
  `auth.peer`/`auth.verify`/`access_log.read`, registry entries `auth.peerAssertion`, `auth.peerVerify`,
  `accessLog.query`; wired `runtimeDomainAppContract` (`peerAssertion`, `peerVerify`, `accessLog`).
  `packages/contracts/runtime/modules/runtime-app/governance.ts`: renamed local duplicate
  `auditExportContract` → `runtimeGovernanceAuditExportRouteContract`.
- **Protocol artifacts/SDK**: `packages/contracts/runtime-protocol/src/{openapi,json-schemas,fake-agent,drift}.ts`
    - `scripts/generate.ts` + `scripts/g05/protocol-coverage.ts`; regenerated `protocol/openapi.json`,
      `protocol/schema/*` (88 schemas + manifest), 15 new vectors → 185 total; `scripts/g05/protocol-coverage.json`
      written; `docs/protocol/runtime-v1.md` updated (§4.16 peer auth, §4.17 access-log, features/scopes/procedure
      table, drift coverage gate). `packages/runtime-sdk` (contract/client/fake-agent/vectors/public-types/fetch/index,
      `client.g05.spec.ts`) exposes `peer.assertion`/`peer.verify`/`accessLog.query`; `options.ts` honors
      `DEPLOYER_RUNTIME_TOKEN_FILE` (explicit option > env > default); publish metadata in `package.json`
      (non-private, MIT, repository/homepage/bugs, `publishConfig` public/provenance, pinned `@orpc/*` 2.0.0-beta.46,
      private workspace deps moved to devDependencies) and `pkg-build.config.ts` external only public `@orpc/*`;
      private workspace type leaks removed (`public-types.ts`, structural `FetchLike`); `API.md` regenerated.
- **Runtime tier**: `runtime-app.module.ts` registers peer/access-log controllers/providers; `app.module.ts`
  imports `RuntimeAppGovernanceModule`; `runtime-app-governance.controller.ts` access middleware inlined per
  procedure. `deployment-execution-workflow.service.ts` uses credential lifecycle service (injected legacy
  `WorkloadTokenServiceShape` still supported), multi-node target ids from queue result
  `targetNodeIds`/`placementNodeIds` or optional `resolveCredentialPlacement`, writes 0400 token file with
  rotation overlap, injects `DEPLOYER_RUNTIME_TOKEN_FILE`/`_PREVIOUS` + read-only bind mount and keeps
  `DEPLOYER_RUNTIME_TOKEN` compat. Token-file mount target split to `/run/deployer-runtime-token` (socket volume
  remains `/run/deployer-runtime`); trusted mount validation in `workload-runtime.guard.ts`; Docker/Swarm/Compose/
  local compose/K8s/Nomad apply the token mount; token file env without trusted mount → typed
  `FAILED_PRECONDITION`.
- **BFF**: `packages/contracts/bff/modules/runtime-app/index.ts` mounts/exports `peer` + `workloadCredentials`;
  `packages/contracts/bff/package.json` explicit `governance`/`peer` subpath exports; `bff.module.ts` imports
  `RuntimeAppGovernanceModule` + `RuntimeAppWorkloadCredentialsModule`; `runtime-app.module.ts` registers peer
  controller/repository/service. `service-observability.service.ts` import alias fix clears the delegation
  collision.
- **Node-agent**: `runtime.module.ts` registers `RuntimePeerController`/`RuntimeAccessLogController`;
  `runtime-transport.module.ts` composes `peer: runtimePeerContract` + `accessLog: runtimeAccessLogRouterContract`
  into `runtimeAppContract`/`RUNTIME_ROUTER`, provides peer/access-log services, `RuntimeGovernanceGateway`,
  `RuntimeQuotaPolicyService` (fallback_default visible source), `RuntimeGovernanceScheduler` + lifecycle, and
  quota resolver (`RuntimeQuotaService` passes `resolveConfig`; metering/release preserved). `RuntimeContextBuilder`
  best-effort syncs effective quota policy when remote policy gate enabled. Admin audit controller confirmed
  registered in `mesh.module.ts` and resolving `RuntimeAuditService`.
- **Guards/specs**: identity `route-guards.spec.ts` accepts `accessDelegated(` only with
  `authenticateDomainAssertion(`; runtime `contract-surface.spec.ts` passes with G05 domain routes;
  `runtime-transport.spec.ts` OpenAPI deep-equality passes with regenerated artifacts.
- **Docs/examples/CLI/MCP**: `apps/doc/content/docs/guides/runtime-*.mdx` cover peer auth/access-log + token-file
  env delivery; `examples/runtime-sdk/peer-discovery` uses typed peer procedures, new `access-log` example;
  `sdks/python`/`sdks/go` READMEs updated; CLI/MCP runtime debug tooling unchanged.

### Post-G04 validation actually run

- `packages/schema`: `vitest run src/global-migrations.spec.ts src/ownership/table-ownership.spec.ts` + G05
  migration specs → **6 files / 37 tests passed**.
- `packages/contracts/runtime-app`: `vitest run` → **11 files / 104 tests passed**; `bun check --no-script` clean.
- `packages/contracts/runtime-protocol`: `vitest run` → **5 files / 35 tests passed**; `check-drift.ts` in sync;
  `conformance.ts --fake-agent --json` exit 0 (185/185); `scripts/g05/check-registry-coverage.ts --json` exit 0
  (`procedures=64 vectors=185 withVector=64 withSuccessVector=64 withOpenApi=64 withFakeAgent=64 issues=0`).
- `packages/runtime-sdk`: `vitest run` → **14 files / 141 tests passed**; `generate-api-reference.ts --check` pass;
  `bun check --no-script` clean; `scripts/g05/check-runtime-sdk-publish.ts` source-mode PASS (37 checks; dist not
  built, `--require-dist` pending); quickstart fake-agent check pass; Python unittest **15 passed**.
- `apps/api/tier/runtime`: `vitest run src/modules/runtime-app src/contract-surface.spec.ts
src/authz-declarations.spec.ts src/modules/deployment/services/workload-token
src/modules/deployment/services/deployment-execution-workflow/deployment-execution-workflow.service.spec.ts` →
  **32 files / 320 tests passed**; runners/binding/supply-chain/token-file/workflow →
  **34 files / 354 tests passed**.
- `apps/api/tier/node-agent`: `vitest run src/modules/runtime src/local/runtime-audit-store
src/transport/runtime-foundation.spec.ts src/transport/runtime-transport.spec.ts
src/transport/service-door.security.spec.ts --hookTimeout=60000` → **35 files / 317 tests passed**.
- `apps/api/tier/bff`: `vitest run src/modules/runtime-app src/authz-declarations.spec.ts
src/orpc/http-surface.spec.ts` → **14 files / 78 tests passed**; service-observability spec 19 passed.
- `apps/dashboard`: G05 pure model specs → **3 files / 19 tests passed**.
- `apps/cli`: installer runtime + runtime command client → **2 files / 9 tests passed**; `apps/mcp`: runtime +
  config → **2 files / 11 tests passed**; `apps/api/tier/identity`: `route-guards.spec.ts` → **3 tests passed**.
- Repository gates: `check-access-requirements.ts` OK (265 controllers; 47 legacy excepted);
  `check-contract-errors.ts` OK (2120 procedures); `check-contract-implementations.ts` OK (2012 procedures,
  7 packages; 1 deferred setup preflight); `check-service-surface-parity.ts` OK.
- No `tsc`/builds/installs/lint/root-wide checks run.

## Remaining primary follow-ups

1. **BFF OpenAPI snapshot**: regenerate `bun --bun scripts/generate-openapi.ts` (and any generated BFF
   SDK/docs types) — snapshot stale vs G04/G05 routes (worker reported 962 vs 1059 ops before regeneration).
2. **Lockfile**: root `package.json`/`bun.lock` unchanged; `packages/runtime-sdk/package.json` dependency moves and
   pinned versions require primary `bun install` + package builds before final type-check/`--require-dist`.
3. **runtime-sdk dist release**: `check-runtime-sdk-publish.ts --require-dist` (pack/import smoke + private-import
   declaration scan) requires `packages/runtime-sdk` build, disallowed in this run.
4. **Tooling absence**: `helm`, `kubectl`, `nomad`, `go` binaries not installed — Helm checks are static
   template/golden assertions (no claimed helm lint), Nomad/K8s use fake clients, Go SDK tests written but unrun.
   Python 3.9.6 present (15 tests passed).
5. **Production multi-node placement**: workflow resolves explicit `targetNodeIds`/`placementNodeIds` from queue
   result or optional `resolveCredentialPlacement`; default falls back to local admin-socket node identity.
   Production node-inventory resolver wiring remains product follow-up.
6. **Token path naming**: node-agent runtime token config/Helm/CLI/binding `tokenPath` legacy default remains
   `/run/deployer-runtime/token`; workload token-file delivery mounts `/run/deployer-runtime-token/token` with
   `DEPLOYER_RUNTIME_TOKEN_FILE` (SDKs honor it; TS SDK env support added). Documented in guides; primary may
   unify defaults if desired.
7. **Existing dashboard `model.spec.ts`** remains failing on concurrent G04 scope drift (pre-existing, not G05).
