# H01 — Runtime identity, access & multi-node control: integration handoff

Bundle **H01** of the H-wave (`docs/feature-wave/H00-roadmap.md`): full-scope workload token minting +
renewal + introspection; multi-node placement resolver + governance fan-out; token delivery file/env
split + unified path defaults; effective policy + quota introspection; app identity/auth hardening
(verified actor claim, secret-reveal permission, app-instance token lifecycle, peer key rotate/retire).

Worktree `/Users/mathis/.local/share/opencode/worktree/hwave`, branch `hwave`, base `363c03050`.
No manager or worker committed or pushed. H06/H07/H08/H10 concurrent edits are preserved; shared
files listed below are either already edited additively in the tree or exact snippets for primary.

## Slots, tables and migrations

H01 owns slots **0318–0322** (`20261216011900`–`20261216012300`).

| Slot      | Migration                                                                                          | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0318      | `packages/schema/migrations/global/20261216011900_0318_app_instance_token_lifecycle/migration.sql` | `app_instances` gains `expires_at` (backfilled `created_at + 30 days` before NOT NULL), `revoked_at`, `token_generation` (default 1, `>=1` check), `claims` jsonb (`kind='app_instance'`, non-empty `scopes` array check), index `app_instances_expires_at_idx`. Idempotent. Drizzle: `packages/schema/src/global/platform/app-instance.ts` (also exports `APP_INSTANCE_TOKEN_KIND`, `APP_INSTANCE_HEARTBEAT_SCOPE`, `appInstanceTokenClaimsSchema`, `DEFAULT_APP_INSTANCE_TOKEN_CLAIMS`). |
| 0319      | `packages/schema/migrations/global/20261216012000_0319_runtime_token_path_default/migration.sql`   | Sets `deployment_runtime_bindings.token_path` default to `/run/deployer-runtime-token/token` and moves rows still on the old platform default `/run/deployer-runtime/token`; custom paths kept. Drizzle: `packages/schema/src/global/runtime/deployment-runtime-binding.ts` `.default('/run/deployer-runtime-token/token')`.                                                                                                                                                               |
| 0320–0322 | unused / reserved                                                                                  | No schema change needed (peer keys/grants and governance tables already exist from 0289/0290).                                                                                                                                                                                                                                                                                                                                                                                             |

Migration specs: `packages/schema/src/global/platform/app-instance-migration.spec.ts`,
`packages/schema/src/global/runtime/runtime-token-path-default-migration.spec.ts`.

### Ownership / barrels

No `table-ownership.ts` or schema/service barrel edits are needed:
`app_instances` is already claimed `'platform'` (`table-ownership.ts:412`),
`deployment_runtime_bindings` is already claimed `'runtime'` (`:625`) and exported by
`packages/schema/src/service/runtime/index.ts:186`; `runtime_app_peer_*` tables are already
claimed `'runtime'` and exported by the runtime service barrel; `app-instances` is already
re-exported by `packages/schema/src/global/platform/index.ts:10`. 0318/0319 only alter existing
tables. 0319 has no new table.

## Feature summaries

### 1. Full-scope workload token minting + renewal + introspection

- Shared scope catalogue: `apps/api/tier/runtime/src/modules/deployment/services/workload-token/workload-token.ts`
  now exposes the full 30-scope catalogue (`RUNTIME_SCOPE_CATALOGUE`), derives
  `DEFAULT_WORKLOAD_TOKEN_SCOPES` from the shipped procedure registry (all scopes required by shipped
  procedures except `secrets.write`), and `deriveDeployedWorkloadTokenScopes` intersects a matching
  capability policy's `allowedScopes`/`allowedFeatures` fail-closed (empty policy => no scopes;
  `secrets.write` remains explicit/grant-only).
- Minting/renewal/rotation: `workload-token.service.ts`, `workload-credential-lifecycle.service.ts`,
  `workload-credential-lifecycle.repository.ts` persist durable rows/events/node-syncs; renewal
  scheduler `workload-credential-renewal.scheduler.ts` registered in
  `apps/api/tier/runtime/src/modules/runtime-app/runtime-app-governance.module.ts` (provider +
  `serviceLifecycle`), rewrites 0400 token files and syncs per node. Rotate transaction rejects a
  `revoked` source with typed conflict (`kind: 'revoked'`), preventing revoked-to-active races.
- Multi-node verifier/sync in node-agent: `workload-token-verifier.service.ts`,
  `workload-credential-sync.service.ts` (+multi-node specs), `controllers/workload-credentials.controller.ts`;
  verifier projects `gen/exp/jti/aud/nodes`, accepts configured platform node-id alias, rejects
  foreign node/credential/expired/retired.
- Introspection: `meta.whoami` additive claims `gen, exp, jti, aud, nodes, features` and
  `GET /v1/secrets...` unchanged; `RuntimeWhoami` extended in contracts/SDK/OpenAPI/JSON Schema.

### 2. Multi-node placement resolver + governance fan-out

- Placement resolver `deployment-credential-placement.resolver.ts` resolves explicit
  `targetNodeIds`/`placementNodeIds`/persisted placement/selector; `deployment-execution-workflow.service.ts`
  and `workload-credential-lifecycle.gateway.ts` mint per-node credentials/snapshots and sync each
  target admin socket. DB read failures name `platform database` + manual recovery path; missing
  socket names `node-admin-transport` and `NODE_AGENT_ADMIN_SOCKETS`. Node-id alias in node-agent
  `runtime-audit-admin.controller.ts` addresses configured platform node id (fallback mesh id).
- Governance fan-out: `NodeAgentGovernancePort` resolves `NODE_AGENT_ADMIN_SOCKETS` sorted node ids
  (`nodes()`); new fan-out service/contracts fan out across all configured sockets in parallel and
  return per-node outcomes + typed per-node `failures` (`nodeId`, `code`, `dependency`,
  `manualPath`, `reason`, `message`) with `ok=false` on any failure (never fake success):
    - runtime contract `runtimeGovernanceContract.audit`: `verifyAll` (`POST /runtime-governance/audit/all/verify`),
      `exportAll` (`POST /runtime-governance/audit/all/export`), `checkpointsAll.list`/`create`
      (`GET/POST /runtime-governance/audit/all/checkpoints`), `retentionStatsAll`
      (`GET /runtime-governance/audit/all/retention/stats`), `retentionApplyAll`
      (`POST /runtime-governance/audit/all/retention/apply`).
    - BFF contract `runtimeAppGovernanceContract.audit` mirrors at `/runtime-app/governance/audit/all/...`
      (`verifyAll`, `exportAll`, `checkpointsAll.list/create`, `retentionStatsAll`, `retentionApplyAll`)
      with controller/service forwarding; tenant/actor derived server-side.
    - Existing single-node procedures keep explicit `nodeId` semantics; `node_id_required` remains for
      ambiguous single-target calls. Fan-out with ≤1 configured node calls the single/legacy path and
      wraps the envelope. Empty/missing retention policy for a node becomes a per-node precondition
      failure while sibling nodes still apply. Each exported node row is persisted per node and hashed;
      each checkpoint is mirrored per node.
- Existing helper services/wiring: `runtime-app-governance.node-gateway.ts`,
  `runtime-app-governance.service.ts`, `runtime-app-governance.controller.ts`,
  `runtime-app-governance.errors.ts`, BFF governance service/controller, tests.

### 3. Token delivery file/env split + unified path defaults

- Workload writer (`workload-token-file.service.ts`, `deployment-execution-workflow.service.ts`,
  `workload-runtime.guard.ts`): mounts `/run/deployer-runtime-token` read-only, writes
  `/run/deployer-runtime-token/token` (0400) and overlap `/run/deployer-runtime-token/token.previous`,
  injects `DEPLOYER_RUNTIME_TOKEN_FILE` (+ `_PREVIOUS` during overlap), strips user-supplied
  `DEPLOYER_RUNTIME_TOKEN`; guard rejects token-file env without trusted mount typed
  `FAILED_PRECONDITION`.
- Unified default via migration 0319 + Drizzle default; SDK default `/run/deployer-runtime-token/token`
  in `packages/runtime-sdk/src/options.ts`/`client.ts`; Go/Python SDKs and CLI/MCP/installer/Helm/
  compose/runtime-binding/guard defaults updated to the unified path. SDK precedence:
  explicit `token` > token file (`tokenFile` > `DEPLOYER_RUNTIME_TOKEN_FILE` > default) > legacy
  `DEPLOYER_RUNTIME_TOKEN` only if token file missing/unreadable/empty; file re-read every request.
  `DEPLOYER_RUNTIME_TOKEN_FILE_PREVIOUS` remains writer-side overlap only.
- CLI/MCP/installer/helm/compose/runtime-binding/guard changes are in tree from prior F3 work.

### 4. Effective policy + quota introspection

- `runtime-policy.service.ts`, `runtime-quota-policy.service.ts`, `runtime-usage.service.ts`,
  `runtime.service.ts`, `runtime-context-builder.service.ts`, `runtime-governance-gateway.service.ts`,
  `runtime-transport.module.ts`: `whoami` advertises `features`, `effectivePolicy`, `quota` from
  persisted policy; `usage.get.quota` honors persisted quota policy with honest source
  (`runtime_defaults` vs `runtime_policy`), policy metadata, null used/remaining with zero samples, and
  typed `503 UNAVAILABLE` `reason: "quota_policy_unavailable"` on failed lookup (never defaults).
- Runtime-tier source endpoint `/app/v1/runtime/quota-policy` validates workload assertion tenant
  claims (`runtime-app-quota-policy-resolution.controller.ts`), policy resolution via runtime-app
  model/service. Contracts `meta/protocol.ts` (`runtimeQuotaSummarySchema`,
  `runtimeEffectivePolicySummarySchema`) and `usage/index.ts` reuse quota summary; SDK types + OpenAPI/
  JSON Schema regenerated.

### 5. App identity/auth hardening

- **Verified actor claim**: `apps/api/shared/src/core/modules/auth/orpc/middlewares/middlewares.ts`
  (`serviceAudienceFromEnv`, `sessionFromActorClaim`, `verifyActorClaimHeader`, `sessionOf`) verifies
  `x-actor-claim` fail-closed (signature, audience/env, expiry, TTL cap, jti replay, actor-only;
  invalid/replayed/wrong audience/service claim -> 401, missing verifier config -> 403, never falls
  back to cookie on present header). BFF `service-auth-context.edge.ts` mints per-audience 30s EdDSA
  claims lazily from `PlatformSecret` ring (current/oldest accepted fallback, `ACTOR_CLAIM_SECRET`
  only fallback); absent header keeps transitional cookie/API-key path. Specs:
  `middlewares.spec.ts`, `service-auth-context.edge.spec.ts`, `actor-claim.spec.ts`.
- **Secret-reveal permission wiring**: BFF/runtime `secrets-providers` and `secret-rotation` reveal
  procedures now use single `accessRequired(PlatformSecretAccess.can('reveal'))` /
  `accessRequired(SecretAccess.can('reveal'))` (`platform.secret:reveal` / `secret:reveal` at platform
  scope) beside existing platform-admin role gate and step-up; metadata/list routes remain delegated.
  SuperAdmin has bundles; platform `admin` must be explicitly granted (specs encode).
- **App-instance token lifecycle/expiry**: `app-instance.service.ts` implements 30-day expiry,
  generation, validated claims/scopes, revocation timestamp, stale sweep/heartbeat reactivation,
  rotate; typed `verifyToken` reasons (`unknown|revoked|expired|stale|invalid_claims|scope_missing`).
  Fleet `requireAppInstance` enforces claims/scope and maps malformed/scope-missing -> 403, other ->
  401; heartbeat allows stale, persists first, bounds `renewUntil` by expiry; register/list expose
  expiry/revocation/generation/claims. New rotate API: fleet
  `POST /platform/app-instances/rotate` (`rotateAppInstanceContract`, `requireAuth` +
  `Settings.can('manage')`, returns raw token once or typed NOT_FOUND) and BFF
  `settings.appInstanceRotate` (`POST /settings/node/instances/rotate`, `requireAuth` +
  `accessDelegated`, ISO expiry). BFF settings mapper carries optional fields; Fleet/BFF specs added.
- **Peer key rotate/retire/revoke**: contracts `runtimeApp.peer.keys.{list,rotate,retire,revoke}`
  (`packages/contracts/bff/modules/runtime-app/peer.ts`); BFF repo/service/controller persist rows
  with derived key hash only, optimistic grant revision, overlap window, retire/revoke idempotency,
  audit rows, tenant scoping. Overlap predicate `peerKeyOverlapWhere` only updates active keys whose
  `expiresAt IS NULL OR expiresAt > now` (no expired-key resurrection; regression test compiles SQL
  predicate with PgDialect). Runtime edge verification enforces key/grant status/expiry/notBefore/
  generation match (`key_generation_mismatch` 401), audience binding, org-scoped key lookup, typed
  failures and audit. CLI `peer-grants` command/service added (registration snippet below).

## Shared wiring snippets (primary applies — NOT edited or still needed)

### 1. Fleet authz declaration count (required for CI)

`apps/api/tier/fleet/src/authz-declarations.spec.ts` currently expects `['platform', 11]`; the new
fleet `rotateAppInstance` route makes it **12**. Concurrent H09 edits in this file also inserted
`acmeHttp01`/`failoverExecution`/`nodeTelemetry`/`registryMutations` into the `converted` map before
`gitProviders`, so the expected ordered list must move `['gitProviders', 31]` after those entries:

```ts
['statusChecks', 4],
['acmeHttp01', 7],
['failoverExecution', 10],
['nodeTelemetry', 3],
['registryMutations', 13],
['gitProviders', 31],
// and in the platform entry above:
['platform', 12],
```

### 2. CLI registration for peer-grants keys (out-of-scope shared modules)

`apps/cli/src/commands/client/client-commands.module.ts`:

```ts
import {
    PeerGrantsCommand,
    PeerGrantsKeysCommand,
    PeerGrantsKeysListCommand,
    PeerGrantsKeysRetireCommand,
    PeerGrantsKeysRevokeCommand,
    PeerGrantsKeysRotateCommand,
} from './runtime-app/peer-grants.command'
// add all six classes to ClientCommandsModule providers array (alongside Access/Security/ServiceAccounts)
```

`apps/cli/src/client/client-services.module.ts`:

```ts
import { PeerGrantsCommandService } from '../commands/client/runtime-app/peer-grants.service'
// providers:
{ provide: PeerGrantsCommandService, useClass: PeerGrantsCommandService.live },
// exports: add PeerGrantsCommandService
```

### 3. Generated artifacts (primary, after builds/deps available)

- BFF OpenAPI snapshot (new BFF governance fan-out procedures, fleet app-instance rotate contract,
  BFF `settings.appInstanceRotate`, BFF peer keys): `bun --bun scripts/generate-openapi.ts`
  (`apps/api/tier/bff/src/orpc/openapi/snapshot-v1.json` currently stale; baseline snapshot has none
  of the new operations).
- BFF generated SDK client: `bun --bun packages/sdk/scripts/generate-sdk.ts --allow-refusals`
  (`packages/sdk/src/generated/client.ts` currently lacks `runtimeApp.peer.keys.*`,
  `runtimeApp.governance` fan-out procedures and `settings.appInstanceRotate`); verify with
  `bun run sdk:check` and `bun run docs:api:check` (SDK docs API reference/manifest).
- Runtime protocol:
  `bun --bun packages/contracts/runtime-protocol/scripts/generate.ts`,
  `bun --bun packages/contracts/runtime-protocol/scripts/check-drift.ts`,
  `bun --bun packages/contracts/runtime-protocol/scripts/conformance.ts --fake-agent --json`,
  `bun --bun scripts/g05/check-registry-coverage.ts --json`.
  In this worktree `packages/transport/orpc/dist` is absent (source-mode), so Bun scripts were run
  with `--tsconfig-override /private/var/folders/ww/y_lt5z4s2793_9tr71_1rn0r0000gp/T/opencode/h01-tsconfig.json`
  (maps `@deployer/orpc-utils` to `packages/transport/orpc/src`); generated bytes are canonical and
  in sync (`check-drift` exit 0). Re-run plain after primary builds deps.
- Runtime SDK API reference: `bun --bun packages/runtime-sdk/scripts/generate-api-reference.ts` then
  `bun --bun packages/runtime-sdk/scripts/generate-api-reference.ts --check`.

### 4. Stale out-of-scope docs (apps/doc — suggested text)

- `apps/doc/content/docs/guides/runtime-protocol.mdx` lines 18, 22-24, 40, 45, 51: replace env-token
  primary/old fallback `/run/deployer-runtime/token` with token file
  `/run/deployer-runtime-token/token` (`DEPLOYER_RUNTIME_TOKEN_FILE`; legacy env only fallback when
  file missing/unreadable/empty), curl read token file, mention whoami new fields/effectivePolicy/quota
  and usage quota semantics.
- `apps/doc/content/docs/guides/runtime-sdk.mdx` lines 76-79, `runtime-sdk-go.mdx` lines 76-77,
  `runtime-sdk-python.mdx` lines 47-48: order is `token` > token file (`tokenFile` >
  `DEPLOYER_RUNTIME_TOKEN_FILE` > `/run/deployer-runtime-token/token`) > legacy env fallback only.
- `apps/doc/content/docs/guides/mcp.mdx` lines 116/119: whoami now includes claims/features/
  effectivePolicy/quota; token env is token-file based.
- Historical bundle docs (`docs/feature-wave/G02/G05/F01/F02-integration.md`) retain superseded
  quota/token notes; do not rewrite history unless desired.

Optional dashboard follow-up (BFF contract now exposes `settings.appInstanceRotate`; no dashboard
route/shell edits made): add `appInstanceRotate: orpc.settings.appInstanceRotate` in
`apps/dashboard/src/domains/settings/endpoints.ts`, mutation hook in `hooks.ts`, invalidation key,
and a rotate action (token shown once) in the managed app-instance settings panel.

### 5. Module registrations already in tree (verify, no primary edit)

- `apps/api/tier/runtime/src/modules/runtime-app/runtime-app-governance.module.ts` registers
  `WorkloadCredentialRenewalScheduler` + `serviceLifecycle`; governance controller/repository/service
  already mounted.
- `apps/api/tier/bff/src/modules/runtime-app/runtime-app.module.ts` adds `PlatformSecret` to module
  context (needed for peer key derivation); peer controller/repository/service already registered.
- `apps/api/tier/bff/src/modules/runtime-app/controllers/runtime-app-governance.controller.ts` /
  runtime counterpart implement the new `audit.*All` procedures.
- `packages/contracts/fleet/modules/platform/index.ts` registers `rotateAppInstance` in
  `platformContract`; root fleet barrel already re-exports it.
- `packages/contracts/bff/modules/runtime-app/index.ts` already `export * from './peer'`;
  `packages/contracts/bff/index.ts` already `export * from './modules/runtime-app/governance'`.
  No barrel edits needed.

## Typed refusals, degraded paths, external dependencies

- **Workload token / lifecycle**: missing platform secret -> `WorkloadTokenMintError`; revoked source
  rotate -> typed `WorkloadCredentialLifecycleConflictError`; target/placement resolution
  `WorkloadCredentialTargetError`; admin-socket transport missing -> `WorkloadCredentialSyncError`
  naming `node-admin-transport` and `NODE_AGENT_ADMIN_SOCKETS`/manual path; DB failures name
  `platform database` + migration/manual path. Integrity/lifecycle writes are persisted; sync/audit
  ledger failures are recorded as `failed` rows/events rather than reported as success.
- **Governance fan-out**: per-node failures carry `code`
  (`RUNTIME_GOVERNANCE_DEPENDENCY_UNAVAILABLE`/`RUNTIME_GOVERNANCE_PRECONDITION_FAILED`),
  `dependency` (`node-admin-transport`, `node-agent runtime audit export`,
  `runtime audit retention policy`), `manualPath`, `reason`, `message`; `ok=false` with partial
  `nodes`/`exports` never fabricates a healthy chain; retention policy missing/disabled is a
  precondition failure for that node; invalid socket map -> `admin_sockets_invalid`; unmapped node ->
  `admin_socket_unmapped`; wrong node answer -> `node_id_mismatch`.
- **Token delivery / SDK**: token-file env without trusted mount -> `FAILED_PRECONDITION`; missing/
  unreadable/empty token file falls back to legacy env only, otherwise typed auth failure; file is
  re-read per request; rotation overlap previous file is writer-side.
- **Policy/quota**: policy lookup failure -> `503 UNAVAILABLE` `quota_policy_unavailable`; corrupt
  stored policy `stored_policy_invalid`; `runtime_defaults` only when no policy/sync disabled;
  `secrets.write` not minted by default; empty policy match fails closed.
- **Actor claim / secrets / app-instance / peer**: invalid/expired/replay/wrong-audience/service
  claim -> 401 `Unauthenticated`; missing verifier audience/platform secret -> 403 `Forbidden`;
  reveal requires `platform.secret:reveal` / `secret:reveal` (plus admin role/step-up); app-instance
  invalid claims/scope missing -> 403, unknown/revoked/expired/stale -> 401; peer key wrong audience
  -> 403 `wrong_audience`, key-generation mismatch -> 401 `key_generation_mismatch`, platform
  secret ring unavailable -> 503 `platform_secret_unavailable`/`peer_key_unavailable`, tenant/key
  lookup is organization-scoped.

## Validation actually run (this continuation)

Consolidated read-only verification pass (all in this worktree):

- Protocol/SDK:
    - `bun --bun --tsconfig-override <h01-tsconfig> packages/contracts/runtime-protocol/scripts/check-drift.ts` → exit 0 (`Protocol artifacts are in sync with source.`).
    - `bun --bun --tsconfig-override <h01-tsconfig> packages/contracts/runtime-protocol/scripts/conformance.ts --fake-agent --json` → exit 0, **187/187** pass, 0 fail/skip/unavailable.
    - `bun --bun --tsconfig-override <h01-tsconfig> scripts/g05/check-registry-coverage.ts --json` → exit 0, 64 procedures / 187 vectors / all 64 vector+success+OpenAPI+fake-agent / 0 issues (`ok: true`).
    - `bun --bun packages/runtime-sdk/scripts/generate-api-reference.ts --check` → exit 0 (`API.md` in sync).
    - `cd packages/contracts/runtime-protocol && bun --bun vitest run src/conformance.spec.ts src/vector-schema.spec.ts src/drift.spec.ts` → 3 files / 20 tests passed.
    - `cd packages/contracts/runtime-app && bun --bun vitest run modules/meta/protocol.spec.ts modules/meta/meta.spec.ts modules/g02-contracts.spec.ts` → 3 files / 40 tests passed.
    - `cd packages/runtime-sdk && bun --bun vitest run src/testing/fake-agent.spec.ts src/testing/vectors.spec.ts src/client.g02.spec.ts src/client.spec.ts src/errors.spec.ts src/token-file-env.spec.ts` → 6 files / 77 tests passed.
- Runtime tier (11 changed specs: governance service, peer controller, workload-token, lifecycle service/repo/gateway, placement resolver, renewal scheduler, deployment-execution-workflow, secrets-providers controller, secret-rotation controller) → 11 files / **151 tests passed**.
- Node-agent (10 changed specs: audit admin/controller, runtime policy/quota/usage/service, credential sync/verifier, runtime-foundation, runtime-transport, `--hookTimeout=60000`) → 10 files / **125 tests passed**.
- BFF (11 changed specs: governance service/controller, peer controller/repo/service/keys service, settings node service + app-instance mappers, secrets-providers/secret-rotation controllers, service-auth-context edge) → 11 files / **63 tests passed**.
- Fleet: `platform.controller.rotate.spec.ts` + `platform.controller.heartbeat.spec.ts` → 2 files / 7 tests passed.
- Shared: `app-instance.service.spec.ts` + `middlewares.spec.ts` → 2 files / 24 tests passed.
- Schema: `runtime-token-path-default-migration.spec.ts` + `app-instance-migration.spec.ts` → 2 files / 6 tests passed.
- Known non-H01 failure in concurrent tree: `cd apps/api/tier/fleet && bun --bun vitest run src/authz-declarations.spec.ts` → 1 failed / 4 passed:
  `platform` expected 11 got 12 (our new rotate route; snippet above) and `gitProviders` expected order before
  H09-added namespaces (concurrent order mismatch; snippet above).
- Formatting: all hand-edited H01 files pass `bun fmt --check`; remaining warnings are in concurrent
  bundle files (`apps/api/tier/bff/src/modules/platform-audit/platform-audit.mapper.ts`,
  `apps/api/tier/fleet/src/authz-declarations.spec.ts`, `docs/feature-wave/H00-roadmap.md`,
  `docs/feature-wave/H06-integration.md`). Generated protocol JSON/SQL are generator-canonical.
- Environment note: this worktree lacks `packages/transport/orpc/dist`; protocol Bun scripts used
  `--tsconfig-override /private/var/folders/ww/y_lt5z4s2793_9tr71_1rn0r0000gp/T/opencode/h01-tsconfig.json`;
  `packages/runtime-sdk/vitest.config.mts` and `packages/contracts/runtime-app/vitest.config.mts` now
  alias `@deployer/orpc-utils` to source for source-mode tests.
- No `tsc`, builds, installs, turbo, whole-workspace tests or root-wide format run.

## Blockers / primary follow-ups

1. Fleet `authz-declarations.spec.ts` count/order snippet (`platform: 12`, `gitProviders` after H09 namespaces) +
   regenerate BFF OpenAPI snapshot/SDK client/docs reference (stale generated artifacts).
2. Register CLI `peer-grants` command/service (snippet above); CLI tests not added because
   registration is out-of-scope shared wiring.
3. Apply stale `apps/doc` guide text updates (snippet above).
4. After primary builds workspace packages/deps, re-run protocol/sdk checks with plain commands
   (without tsconfig override) and run repository gates.
5. Non-blocking hardening follow-ups from audits: workload credential removed-target-node retirement
   sync, cross-replica renewal locking, audit append propagation policy, placement production
   selector resolver wiring; governance new fan-out procedures need dashboard/CLI UI wiring if
   desired.
