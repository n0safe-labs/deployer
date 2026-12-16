# G01 integration — runtime foundation & app context

Bundle **G01** of the G-wave roadmap (`docs/feature-wave/G00-roadmap.md`): capability/scope/procedure policy
control plane + single registry; delegated workload gateway + durable server-side `Idempotency-Key` dedupe; app
config snapshot/ETag/watch SSE; app flag evaluate/versioned snapshot/watch; identity context + deployment
metadata + discovery wait + trace propagation.

Worktree: `/Users/mathis/.local/share/opencode/worktree/gwave`, branch `gwave`, HEAD `c34e7c23c` (includes F01–F10).
Nothing committed or pushed. G01-owned files only were edited; primary applies the shared-file snippets below and
regenerates root OpenAPI snapshot / lockfile / CI gates.

## Status

- **Done** for G01 source/config/flags/identity/deployment/discovery/trace implementation, worker tests, integration
  doc and scoped type checks. One node-agent bug found by the end-to-end integration spec (quota release method
  extraction) is fixed with a regression test. No commits or pushes.
- **Primary follow-ups** remain only where the G-wave split reserves shared root files (app-module registrations,
  lockfile/`bun install`, BFF OpenAPI snapshot, CI gates, and the concurrent G06/G07 ownership entries) — exact
  snippets and paths below.

## Slots and tables claimed

- **0268** `packages/schema/migrations/global/20261216002900_0268_runtime_capability_policy/migration.sql`
    - `runtime_capability_policies` (Drizzle: `packages/schema/src/global/runtime/capability-policy.ts`):
      organization/project/deployment-scoped effective runtime policy with `allowed_features`, `denied_procedures`,
      `allowed_scopes`, optimistic `revision`, tenant `organization_id`, scope coherence CHECKs and unique
      `(organization_id, scope_kind, scope_ref)`.
    - Statement-level change-notify trigger/function for `feature_flags`, `deployments`, `deployment_manifests`,
      `runtime_capability_policies`, `environment_variables` (for event-driven config/flags watch SSE; no polling).
- **0269–0272 are reserved and intentionally unused** (no global migration): durable idempotency lives in the
  existing node-local `runtime-governance.db` (`runtime_idempotency_records` appended migration step); config watch
  history and flag snapshot versions are derived in the owning runtime app service from the sealed release manifest /
  flags rows and an in-memory per-workload cursor ring; workload token environment UUID is a signed claim, not a new
  global column.
- Ownership registry: `runtime_capability_policies: 'bff'` + shared reader `runtime`; `feature_flags` shared reader
  `runtime` (operator editor stays BFF).

## Shared-file snippets (primary applies)

### BFF module registration

`apps/api/tier/bff/src/bff.module.ts` — add import and module import entry:

```ts
import { RuntimeAppModule } from './modules/runtime-app/runtime-app.module'
// imports: [..., RuntimeAppModule]
```

### Domain app route module registrations

G01 added dedicated `modules/runtime-app/runtime-app.module.ts` files but (per G-wave rule) did not edit the root app
module registrations. Primary applies:

- `apps/api/tier/runtime/src/app.module.ts`:

```ts
import { RuntimeAppRouteModule } from './modules/runtime-app/runtime-app.module'
// imports: [..., RuntimeAppRouteModule]
```

- `apps/api/tier/project/src/app.module.ts`:

```ts
import { ProjectRuntimeAppRouteModule } from './modules/runtime-app/runtime-app.module'
// imports: [..., ProjectRuntimeAppRouteModule]
```

- `apps/api/tier/fleet/src/app.module.ts`:

```ts
import { FleetRuntimeAppRouteModule } from './modules/runtime-app/runtime-app.module'
// imports: [..., FleetRuntimeAppRouteModule]
```

- `apps/api/tier/health/src/app.module.ts`:

```ts
import { HealthRuntimeAppRouteModule } from './modules/runtime-app/runtime-app.module'
// imports: [..., HealthRuntimeAppRouteModule]
```

- `apps/api/tier/identity/src/app.module.ts`:

```ts
import { IdentityRuntimeAppRouteModule } from './modules/runtime-app/runtime-app.module'
// imports: [..., IdentityRuntimeAppRouteModule]
```

### Workspace dependencies / lockfile

New workspace dependency `@deployer/runtime-app-contracts: "*"` in:

- `packages/contracts/bff/package.json` (plus `./modules/runtime-app` subpath export)
- `apps/api/tier/{runtime,project,fleet,health,identity}/package.json`
- `apps/api/tier/node-agent/package.json` (also `@deployer/runtime-protocol: "*"` for the generated OpenAPI
  generator helper; node-agent keeps `@deployer/runtime-app-contracts`)

Direct shared-file edits made by G01 (minimal, listed so primary can verify): `packages/contracts/bff/index.ts`
(import/type/router mount/barrel export for `runtimeApp`), `packages/contracts/bff/package.json`, `packages/schema/src/global/runtime/index.ts`,
`packages/schema/src/ownership/table-ownership.ts`, `packages/effect/unix/src/auth/unix-auth.provider.ts`
(additive optional fields). Root `package.json`/`bun.lock`/CI untouched; primary runs `bun install`.

### Generated / shared artifacts (primary)

- Regenerate BFF OpenAPI snapshot (`bun --bun scripts/generate-openapi.ts`) for the new `runtimeApp` BFF namespace.
- Regenerate runtime SDK API reference after final protocol OpenAPI generation (`cd packages/runtime-sdk && bun --bun scripts/generate-api-reference.ts`); protocol OpenAPI `summary`/`description` for watch paths changed when watch contracts moved from `.read()` to `.list()`.
- Dashboard literal allowlist: new domain is `.ts` model/spec only (no JSX copy, no nav/route) — no allowlist entries.
- Protocol artifacts `protocol/openapi.json`, `protocol/schema/*.json`, `protocol/vectors/*.json` and SDK `API.md`
  are regenerated by G01 scripts (see validation). `packages/contracts/runtime-protocol/src/index.ts` is a small
  source entry re-exporting `../index` so Vitest's workspace source alias (`@deployer/runtime-protocol` →
  `packages/contracts/runtime-protocol/src`) resolves in apps/tests; keep it in the contracts commit.
- Root lockfile as above.
- `packages/effect/unix/src/auth/unix-auth.provider.ts` received a two-line additive type change (`organizationId?`, `environmentId?` on `WorkloadPrincipal`) so verifier/app code is typed; keep unless primary prefers moving it to a snippet.

## Feature summaries

### 1. Runtime capability/scope/procedure policy control plane + single registry

- `packages/contracts/runtime-app/modules/meta/protocol.ts` is the single source: `runtimeProcedureRegistry`
  (id, method, path, action, feature, scope, servedBy, stream/mutation), `RUNTIME_SERVED_FEATURES`,
  `RUNTIME_SCOPE_CATALOGUE`, `runtimeProcedureForPath`, `runtimeProcedureFeature`.
- `packages/contracts/runtime-protocol/src/constants.ts` derives `RUNTIME_FEATURES`, `RuntimeProcedure`,
  `RUNTIME_PROCEDURE_FEATURE`, `RUNTIME_PROCEDURE_SCOPE` from the registry; drift tests assert equality and coverage.
- Persisted operator policy: `runtime_capability_policies` (migration 0268) with BFF contract/service/repo/controller
  (`runtimeApp` namespace: list/create/update/delete) and dashboard pure model (`apps/dashboard/src/domains/runtime-app`).
- Node-agent policy derives action/scope/stream from the registry, consumes the effective policy (domain app
  `/app/v1/runtime/policy` loader), denies unknown/unmapped procedures, and boot-refuses unserved advertised features
  with typed `RuntimeFeatureConfigError`.

### 2. Delegated workload gateway + durable `Idempotency-Key` dedupe

- Shared workload assertion helper/contracts (`@deployer/runtime-app-contracts` domain module): short-lived
  audience-bound HMAC assertion signed from the node's platform secret ring, carried in
  `x-deployer-workload-assertion` with request id, traceparent, workload/org/project/environment/service/deployment,
  scopes and node.
- Node-agent `RuntimeDomainGateway` mints and forwards assertions to the owning domain app contracts
  (`runtime`, `project`, `fleet`, `health`, `identity`) over the service catalog URL; fail-closed typed errors
  (`domain_unavailable`, `domain_not_found`, cursor errors; response bodies never leaked).
- Minimal domain app route layer in all five domain services verifies assertion signature/audience/expiry/scopes
  (401 `UNAUTHENTICATED`, 403 `PERMISSION_DENIED`, 503 when platform secret unavailable) and exposes the owning read
  routes (runtime deployment/config/flags/policy/watch; project environment; fleet node; health service; identity
  organization; common context route).
- Node-local governance SQLite appends step 2 (`runtime_idempotency_records`): PK `(workload_key, idempotency_key)`,
  `body_hash`, state, response status/body, original `request_id`, TTL/expiry; atomic begin/complete/abort/prune.
  `RuntimeIdempotencyService` replays original result/status, conflicts on different body (409
  `idempotency_conflict`), validates key (400 `invalid_idempotency_key`), maps store down to 503
  `idempotency_store_unavailable`, never puts request/response bodies in errors. Single mutating public contract:
  `POST /api/v1/flags/evaluate` uses it; later bundles reuse `RuntimeIdempotencyService.run`. The integration spec
  also caught and fixed `RuntimeQuotaServiceImpl.release` being extracted unbound by the transport (it is now a bound
  method property so concurrency/stream leases are actually released).

### 3. App config snapshot + revision ETag + config watch SSE

- `GET /api/v1/config` returns `{revision, etag, updatedAt, env, settings, redactedKeys}` built from the sealed
  deployment release manifest + non-secret environment rows + own injected `DEPLOYER_*` non-secret values; secret-like
  keys and secret manifest refs are omitted/redacted; no bulk platform secret read.
- `GET /api/v1/config/watch` SSE is event-driven (Postgres statement-change triggers on relevant tables, no polling):
  cursor/replay ring per workload, emits revision/etag/updatedAt/changedKeys and entitled sanitized values only;
  malformed cursor -> 400 `INVALID_ARGUMENT`; expired/foreign cursor -> 412 `FAILED_PRECONDITION`
  `cursor_expired`; domain unavailable -> 503 `UNAVAILABLE` `domain_unavailable`; unknown config -> 404.
- Feature `config`, scope `config.read`; `If-Match` mismatch -> 412 `etag_mismatch`; SDK `config.get`/`config.all` and
  resumable `config.watch`.

### 4. App flag evaluation + versioned snapshot/watch + subject context

- Flag rows remain written by the BFF operator editor (`feature_flags` shared reader `runtime`); runtime app service
  evaluates using the pure `evaluateFeatureFlag` (`@deployer/schema`) with organization/project/environment/service
  from the workload assertion and subject from `x-deployer-subject-id` header or body `subjectId`.
- `POST /api/v1/flags/evaluate` requires explicit caller fallback, returns `source: fallback` + `reason: unknown` for
  unknown flags, respects kill switch/kind mismatch/scope ranking/rollout; deterministic subject rollout; no invented
  defaults; idempotent with `Idempotency-Key`.
- `GET /api/v1/flags` versioned snapshot (`version`, `etag`, `generatedAt`, `subjectId`, normalized flags without
  actor metadata) and `GET /api/v1/flags/watch` event-driven cursor/replay SSE with `changedKeys`/versioning; feature
  `flags`, scope `flags.read`; SDK `flags.evaluate`/`snapshot`/`watch`; parity tests with pure evaluator.

### 5. Identity context + deployment metadata + discovery wait + trace propagation

- Workload token claims and verifier carry `organizationId` (from `org`) and `environmentId` UUID; token catalogue
  adds `config.read`/`flags.read`; missing/invalid environment UUID fails closed; additive whoami carries
  `organizationId`/`environmentId` UUID.
- `GET /api/v1/meta/deployment` returns own deployment/organization/project/environment UUIDs plus
  `release`, `image`, `replicas`, `startedAt` from runtime deployment/sealed manifest; 404/503 typed.
- Discovery health probes real `/health/ready` endpoint of the selected replica (no fabricated `healthy: true`);
  `discovery.wait` bounded poll returns ready service or 504 `DEADLINE_EXCEEDED` with timeout reason; SDK
  `discovery.waitFor`; cancellation/interruption and flapping covered by tests.
- W3C `traceparent` + `X-Request-Id` preserved from door through context, gateway delegation, domain context,
  error details and audit events (`runtime_audit_events.traceparent`; node-local SQLite migration step 3 adds the
  column; legacy null-traceparent rows keep v1 hash and a non-null traceparent is appended to the hashed array so
  tamper/removal is detected); invalid incoming `traceparent` gets a fresh root; SDK optional `traceparent` header
  option.

## Typed refusals / degraded paths

- Policy/control plane: BFF policy validation/stale/duplicate/not-found conflicts typed; unknown/unmapped runtime
  procedure denied 403; unserved advertised feature refuses boot with `RuntimeFeatureConfigError`.
- Delegation: missing/invalid/expired/wrong-audience assertion -> 401 `UNAUTHENTICATED`; missing assertion scope ->
  403 `PERMISSION_DENIED`; domain unavailable/timeout/invalid response -> 503 `UNAVAILABLE` `domain_unavailable`;
  domain 404 -> 404; no body/secret leak in messages.
- Idempotency: invalid key -> 400 `INVALID_ARGUMENT` `invalid_idempotency_key`; different body/in-progress -> 409
  `CONFLICT` (`idempotency_conflict`/`idempotency_in_progress`); store down -> 503 `UNAVAILABLE`
  `idempotency_store_unavailable`; expired entries treated as new/pruned; request/response bodies never in errors.
- Config/flags: 404 when own deployment/config/flag source absent; 412 cursor expired/etag mismatch; 503 domain or
  store unavailable; SSE watch cursor is opaque and resumable; expired cursor is a typed refusal, never a silent
  restart from beginning.
- Discovery/trace: timeout -> 504 `DEADLINE_EXCEEDED` reason `timeout`; invalid wait query -> 400 via contract;
  unavailable domain/platform secret -> 503; unknown service resolve remains 404; health probe failure is false/unhealthy,
  never true by default.
- Reserved slots 0269–0272 intentionally have no global migration; node-local governance DB persists idempotency.

## Validation run

Subagent/worker results (all commands in `/Users/mathis/.local/share/opencode/worktree/gwave`; no `tsc`/builds/installs):

- `packages/contracts/runtime-app` vitest — 5 files, 40 tests passed.
- `packages/contracts/runtime-protocol` vitest — 5 files, 34 tests passed.
- `bun --bun packages/contracts/runtime-protocol/scripts/check-drift.ts` — in sync.
- conformance `--fake-agent --json` — 70/70 passed (62 existing + 8 new).
- `packages/schema` `src/global-migrations.spec.ts`, `src/ownership/table-ownership.spec.ts`, `src/global/runtime/capability-policy.spec.ts` — 3 files, 24 tests passed (earlier worker run; concurrent G06/G07 tables later made the shared ownership spec fail as noted below).
- BFF `src/modules/runtime-app` — 1 file, 12 tests passed.
- Dashboard `src/domains/runtime-app` — 1 file, 7 tests passed.
- Node-agent `runtime-audit-store.spec.ts` — 18 tests passed.
- Runtime workload-token specs (`workload-token.spec.ts`, `workload-token.service.spec.ts`) — 2 files, 19 tests passed.
- Node-agent `workload-token-verifier.service.spec.ts` — 17 tests passed.
- Runtime SDK targeted specs `src/client.g01.spec.ts src/testing/fake-agent.spec.ts src/testing/vectors.spec.ts src/client.spec.ts src/helpers/helpers.spec.ts` — 5 files, 64 tests passed; `scripts/generate-api-reference.ts --check` exit 0.
- Node-agent `runtime-idempotency.service.spec.ts` + `runtime-discovery-health.service.spec.ts` — 2 files, 27 tests passed.
- Domain app routes: project 3 files / 24 tests, fleet 3/22, health 3/22, identity 3/22 passed.
- Runtime domain app routes/model/watch/auth — 5 files, 58 tests passed.
- Node-agent gateway/config/flags/deployment/trace/SSE specs — 6 files, 44 tests passed.
- Node-agent audit/trace context specs — 3 files, 29 tests passed.

Manager re-runs after G01 integration/contract changes:

- `cd packages/contracts/runtime-app && bun --bun vitest run` — 5 files, 40 tests passed.
- `cd packages/contracts/runtime-protocol && bun --bun vitest run` — 5 files, 34 tests passed; `scripts/check-drift.ts` — in sync; `scripts/conformance.ts --fake-agent --json` — exit 0 (70/70, summary from worker).
- `cd packages/runtime-sdk && bun --bun vitest run src/client.g01.spec.ts src/testing/fake-agent.spec.ts src/testing/vectors.spec.ts src/client.spec.ts src/helpers/helpers.spec.ts` — 5 files, 64 tests passed; `generate-api-reference.ts` regenerated API.md and `--check` passed.
- `cd packages/schema && bun --bun vitest run src/global-migrations.spec.ts src/ownership/table-ownership.spec.ts src/global/runtime/capability-policy.spec.ts` — `global-migrations` 4/4 + capability-policy 7/7 pass; `table-ownership.spec.ts` fails only on 7 unclaimed tables added concurrently by G06/G07 (see Blockers).
- `cd apps/api/tier/bff && bun --bun vitest run --config vitest.config.mts src/modules/runtime-app` — 1 file, 12 tests passed.
- `cd apps/dashboard && bun --bun vitest run --config vitest.config.mts src/domains/runtime-app` — 1 file, 7 tests passed.
- `cd apps/api/tier/runtime && bun --bun vitest run src/modules/runtime-app src/modules/deployment/services/workload-token/workload-token.spec.ts src/modules/deployment/services/workload-token/workload-token.service.spec.ts` — 7 files, 77 tests passed.
- Domain services: project 24/24, fleet 22/22, health 22/22, identity 22/22 passed.

Node-agent integration validation:

- `cd apps/api/tier/node-agent && bun --bun vitest run src/transport/runtime-foundation.spec.ts --hookTimeout=60000` — real Unix socket + stub domain HTTP server: 1 file, 6 tests passed (config snapshot sanitization/delegation, config watch SSE cursor/sanitization, flags snapshot/evaluate/watch + subject header, idempotency replay/409 conflict/400 invalid key, effective policy 403 + domain 503 mapping, deployment metadata/traceparent/audit verify/error trace echo).
- `cd apps/api/tier/node-agent && bun --bun vitest run <18 G01 spec files: runtime-audit-store, runtime-audit, runtime-context-builder, runtime-idempotency, runtime-discovery-health, runtime-domain-gateway, runtime-domain-sse, runtime-config, runtime-flags, runtime-deployment, runtime-trace, workload-token-verifier, runtime-policy, runtime.service, runtime.controller, runtime-transport, runtime-quota, runtime-foundation>` — 18 files, 184 tests passed (`--hookTimeout=60000`), including the quota-binding regression.
- `packages/contracts/runtime-protocol`: `bun check --no-script` — no type errors in 39 files.
- Final full validation pass (after all type-check fixes, 20:21–20:23 UTC):
    - `cd packages/contracts/runtime-app && bun --bun vitest run` — 5 files, 40 tests passed.
    - `cd packages/contracts/runtime-protocol && bun --bun vitest run` — 5 files, 34 tests passed; `scripts/check-drift.ts` — "Protocol artifacts are in sync with source."; `scripts/conformance.ts --fake-agent --json` — 70/70 pass, 0 fail.
    - `cd packages/runtime-sdk && bun --bun vitest run src/client.g01.spec.ts src/testing/fake-agent.spec.ts src/testing/vectors.spec.ts src/client.spec.ts src/helpers/helpers.spec.ts` — 5 files, 64 tests passed; `scripts/generate-api-reference.ts --check` — exit 0.
    - `cd packages/schema && bun --bun vitest run src/global-migrations.spec.ts src/global/runtime/capability-policy.spec.ts` — 2 files, 11 tests passed.
    - `cd apps/api/tier/bff && bun --bun vitest run --config vitest.config.mts src/modules/runtime-app` — 1 file, 12 tests passed.
    - `cd apps/dashboard && bun --bun vitest run --config vitest.config.mts src/domains/runtime-app` — 1 file, 7 tests passed.
    - `cd apps/api/tier/runtime && bun --bun vitest run src/modules/runtime-app src/modules/deployment/services/workload-token/workload-token.spec.ts src/modules/deployment/services/workload-token/workload-token.service.spec.ts` — 7 files, 77 tests passed.
    - Domain services: `cd apps/api/tier/<svc> && bun --bun vitest run src/modules/runtime-app` — project 3 files/24 tests, fleet 3/22, health 3/22, identity 3/22 passed.
    - Scoped `bun check --no-script` on owned dirs: `packages/contracts/runtime-app` 0 errors; `packages/contracts/runtime-protocol` 0 errors; `packages/runtime-sdk` 0 errors; `packages/schema/src/global/runtime/capability-policy.ts` 0 errors; `apps/dashboard/src/domains/runtime-app` 0 errors. Project/fleet/health/identity owned `modules/runtime-app` dirs have 0 errors (remaining errors are shared `apps/api/shared` missing prebuilt dist modules in shared worktree); runtime owned dir has only the stale local `@deployer/schema/global/runtime/capability-policy` dist-types TS2307 (source exists; resolved after primary build/install); node-agent owned files show only missing-module cascades from the same ignored local dists. BFF owned dir has only the same stale `@deployer/schema` dist-types TS2307.

## Blockers / primary follow-ups

- Shared worktree has concurrent G06/G07 manager changes; at validation time `packages/schema/src/ownership/table-ownership.spec.ts`
  fails on 7 tables owned by those bundles (`deployment_retry_policies`, `sso_config_state`, `sso_domain_verifications`,
  `sso_provider_runtime_state`, `template_registry_events`, `template_registry_sources`, `template_rollouts`) not claimed
  in `TABLE_OWNERSHIP` yet. G01's own ownership assertions and `global-migrations.spec.ts` pass; primary merges the
  registry entries.
- Primary applies the root app-module registrations / BFF module registration / lockfile / BFF OpenAPI snapshot
  snippets above; ignored local symlinks and prebuilt `dist`/tooling artifacts used for tests are not committed.
- No database migration was applied locally (per G01 prompt no local Postgres); migration 0268 is verified by static
  spec assertions against its SQL and Drizzle metadata. Postgres LISTEN/NOTIFY trigger behaviour is not exercised
  against a live database in this worktree.
- Local type-check caveat: new source-only schema exports (`@deployer/schema/global/runtime/capability-policy`) and
  workspace packages resolve through ignored local prebuilt `dist` artifacts copied from the sibling worktree; `bun
check --no-script` reports TS2307 in those shared files until primary runs `bun install`/builds normal artifacts.
  Source paths are correct and all targeted runtime tests (Vitest resolves source) pass.
- The full node-agent error list from `bun check --no-script` includes pre-existing missing-module cascades from
  ignored local dist artifacts and unrelated concurrent bundle files; no owned-file source error remains after fixes.

## Commit plan

None from workers/manager (per G-wave rules, primary integrates and commits). Suggested grouping:

1. **Schema / policy persistence** → `packages/schema/migrations/global/20261216002900_0268_runtime_capability_policy/**`,
   `packages/schema/src/global/runtime/{capability-policy.ts,capability-policy.spec.ts,index.ts}`,
   `packages/schema/src/ownership/table-ownership.ts` → `feat(runtime): persist capability policy and change notify triggers`.
2. **Contracts / protocol / SDK** → `packages/contracts/runtime-app/**`, `packages/contracts/runtime-protocol/**`,
   `protocol/**`, `packages/runtime-sdk/**`, `docs/protocol/runtime-v1.md` → `feat(runtime): add G01 protocol registry,
config/flags/deployment/discovery contracts and SDK`.
3. **Node-agent governance + gateway** → `apps/api/tier/node-agent/src/**` → `feat(runtime): delegate workload
gateway, idempotent mutations, config/flags watch, discovery health and trace propagation`.
4. **Domain app route layers / token claims** → `apps/api/tier/{runtime,project,fleet,health,identity}/**`,
   `packages/effect/unix/src/auth/unix-auth.provider.ts` → `feat(runtime): add domain app routes and identity context`.
5. **Operator control plane** → `packages/contracts/bff/modules/runtime-app/**`, `packages/contracts/bff/{index.ts,package.json}`,
   `apps/api/tier/bff/src/modules/runtime-app/**`, `apps/dashboard/src/domains/runtime-app/**` → `feat(runtime): add
capability policy control plane and dashboard model`.
6. **Integration doc** → `docs/feature-wave/G01-integration.md` → `docs(runtime): record G01 integration follow-ups`.
