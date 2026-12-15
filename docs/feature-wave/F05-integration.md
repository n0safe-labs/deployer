# F05 — Preview policy and lifecycle (integration)

Bundle F05 of the F-wave roadmap (`docs/feature-wave/F00-roadmap.md`): three features —
(1) enforce group `previews.*` policy in fleet/runtime with the documented legacy fallback,
(2) preview protection + approval queue + preview-scoped secret/dependency bindings, and
(3) preview operator controls (trigger/retry/redeploy/extend/teardown) with approval queue,
filters, connection detail sheet and paging beyond the old fixed 100.

Workers ran on disjoint paths. Nothing was committed or pushed. This doc lists the
shared-file snippets the primary must wire, the tables/slots claimed, the real behaviour,
the degraded paths accepted, and the exact commands the manager ran.

## Slots and tables claimed

- Migration `0251` — `packages/schema/migrations/global/20261216001200_0251_preview_protection_approvals/migration.sql`
    - `preview_approvals` (`packages/schema/src/global/platform/preview-environment.ts`: `previewApprovals`)
    - `preview_access_states` (`previewAccessStates`)
- Migration `0252` — `packages/schema/migrations/global/20261216001300_0252_preview_scoped_resources/migration.sql`
    - `preview_secret_bindings` (`previewSecretBindings`)
    - `preview_dependency_bindings` (`previewDependencyBindings`)
- Migration `0253` — `packages/schema/migrations/global/20261216001400_0253_preview_operator_actions/migration.sql`
    - `preview_operator_actions` (`previewOperatorActions`)

All five tables are declared in the existing, already-exported
`packages/schema/src/global/platform/preview-environment.ts` (platform barrel already does
`export * from './preview-environment'`, so no platform barrel edit is needed). Ownership:

- **fleet-owned**: `preview_approvals`, `preview_access_states`, `preview_operator_actions`.
- **shared (writer fleet, reader runtime)**: `preview_secret_bindings`,
  `preview_dependency_bindings` — runtime reads them when injecting preview environment
  values and when applying preview dependency bindings to a preview run plan.

SQL is idempotent (`CREATE TABLE/INDEX IF NOT EXISTS`, named FK/check constraints,
partial unique index for one pending approval per preview). Secret values use the existing
encryptedText codec; no read path returns them (views expose `hasValue` only).

## What is real

### 1. Canonical `previews.*` policy enforcement (fleet + runtime)

- **Canonical model** in `packages/contracts/runtime/modules/deployment/previews.ts`
  (exported through the existing `modules/deployment/index.ts` wildcard):
  `previewPolicySchema`, `resolvePreviewPolicy`, `previewPolicyProblems`,
  `previewPolicyTtlAt`, `evaluatePreviewTriggerRules`, `applyPreviewUrlPattern`.
- **Resolution** in `apps/api/tier/fleet/src/modules/previews/preview-policy.service.ts`
  (`PreviewPolicyResolver`, tag + `live`): walks the service's `groups` lineage root→leaf,
  applies `group_settings` rows with the same precedence runtime uses (enforced wins over
  everything; else nearest/deepest group; `envKind='preview'` beats unscoped at the same
  group), reads only `previews.*` keys, and falls back to the legacy
  `projects.settings.autoCleanupDays` / `maxPreviewEnvironments` when no `previews.*` key
  is stored anywhere in the lineage.
- **Documented fallback** (`resolvePreviewPolicy`):
    - `previews.enabled` unspecified → **true** (legacy compatibility: previews that worked
      without any preview policy keep working). Explicit `false` refuses with
      `previews_disabled`.
    - `previews.ttl` (`6h|24h|3d|7d|merged`) → `ttlHours` 6/24/72/168/null; unset falls back
      to legacy `autoCleanupDays` (bounded 1..365, default 30) × 24; `merged` means no
      expiry (`ttlAt = null`).
    - `previews.maxConcurrent` (1..100) → cap; unset falls back to legacy
      `maxPreviewEnvironments` (1..50, default 10). `maxPreviews` stays an alias for existing
      callers.
    - `previews.baseline` default `auto`; `previews.urlPattern` default
      `pr-{number}.{service}.{domain}`; `previews.protection` default `none`;
      `previews.approval` default false; `previews.dependencies` default `read-only`;
      `previews.secrets` default `preview-scoped`; `previews.triggers`/`previews.provides`
      parsed JSON (malformed → null + a problem).
    - Problems refused everywhere: `preview_policy_production_write_refused` (baseline
      `production` + dependencies `read-write`), `preview_policy_production_secrets_refused`
      (production + `inherit-baseline` secrets), `preview_policy_url_pattern_invalid`
      (pattern needs `{domain}` and at least one of `{number}|{service}|{branch}`),
      `preview_policy_triggers_invalid`, `preview_policy_provides_invalid`.
- **Fleet enforcement**:
    - legacy `PreviewEnvironmentStore.findPolicyForService` now delegates to the canonical
      resolver and returns the full `PreviewPolicy` plus legacy-compatible
      `autoCleanupDays`/`ttlHours`/`maxPreviews`; all four provider webhook-dispatch cleanup
      paths and `PreviewProvisioningService` read the one policy.
    - `PreviewProvisioningService.assess` refuses disabled/problem previews before DNS/route
      (`previews_disabled`, policy problems), enforces `maxConcurrent` before any resource is
      created (existing preview refresh still admitted), passes merged TTL (`null` writes no
      expiry), and renders a custom `urlPattern` into the host when it differs from the
      default (default keeps the existing `<previewName>.<zone>` host so existing behaviour
      and tests are stable).
    - `PreviewLifecycleService` (webhook + operator paths) reads the resolver when wired,
      refuses disabled/problem previews (row `skipped`, provider check failure, typed reason),
      sets TTL from the policy (no fixed 7d constant), enforces trigger rules for create/update
      and close/merge (no matching destroy rule retains the preview; no matching create rule
      skips it; `pr_opened`/`pr_updated`/`pr_closed`/`pr_merged` events; condition evaluator
      covers available fields event/branch/baseBranch/draft/fork/repo/prNumber/commit; unknown
      fields fail closed), and runs the optional `PreviewAdmissionGate` before deployment.
      Resolver/gate are optional Effect services so existing unit fakes without them keep the
      legacy path; the module wires both.
- **Runtime enforcement**:
    - `DeploymentService` resolves the canonical policy from the runtime configuration seed
      (`settings` already carries the merged group settings) + project settings before any
      preview attempt and refuses `previews.enabled=false` / policy problems with
      `RuntimeForbidden` naming `previews_disabled` / the policy problem (non-preview
      environments are a no-op). Existing fork opt-in (`allowForkPrPreviews`) stays.
    - Preview overlay obeys `previews.secrets`: `inherit-baseline` merges baseline + preview
      variables + resolved preview bindings; `preview-scoped` withholds baseline values and
      keeps preview variables + resolved bindings; `none` withholds baseline and bindings and
      keeps only preview variables; fork previews stay empty regardless. (The runtime only has
      flat env maps and cannot classify base keys as secrets, so the safe choice is
      withholding the baseline for both `preview-scoped` and `none`.)
    - Preview-scoped secret bindings for the service are loaded from
      `preview_secret_bindings` when a preview deploys: `literal` uses the sealed value,
      `environment-variable` resolves the named key from the effective environment, and a
      missing required value/`platform-secret` refuses with a typed `RuntimeForbidden` naming
      the missing secret config.
    - `deployPreviewRun` applies stored `preview_dependency_bindings` overrides
      (`applyPreviewDependencyBindings`: mode/seed/externalUrl/linkConfig merge) and then
      enforces `previews.dependencies` (`read-only` permits only `shared`/`external`; seeding
      only on owned modes; external requires `externalUrl`) and each dependency service's
      `previews.provides` (`own` for isolated/ephemeral, non-empty shared access for
      shared/staging; malformed document refused) when an explicit group policy exists.
- **Dashboard policy editor/summary** now says the policy is enforced by fleet/runtime
  instead of advisory (copy centralised in `apps/dashboard/src/domains/previews/copy.ts`).

### 2. Preview protection, approval queue, preview-scoped secrets/dependencies

- **Approval queue**: `preview_approvals` rows are created by the admission gate when
  `previews.approval` is true and no approved/rejected row exists for the preview's head
  SHA. Preview stays `queued` with detail `awaiting_approval`; no deployment is triggered.
  A partial unique index allows one pending row per preview; redelivery reuses it. Approve
  marks the row approved (`decidedBy`/`decidedAt`) and calls
  `PreviewLifecycleService.resumePreviewAfterApproval` (the same retry/provision path);
  reject marks it rejected, marks the preview `skipped` (`approval_rejected`) and publishes
  a failure check best-effort. Every decision is also written to the operator action ledger.
  `PreviewAdmissionService` implements the gate and list/approve/reject; approve/reject
  refuse `preview_approval_not_pending` / `FleetNotFound` with typed errors.
- **Protection/access state**: `preview_access_states` persists one row per preview
  (`mode`, `status`, `enforced`, `reason`, optional `tokenHash`). `none` is stored as
  `active`/`enforced=true`. `sign-in` and `token` are **not** fabricated as enforced: the
  gate stores `refused`/`enforced=false` with a typed reason naming the missing dependencies
  (auth provider config + Traefik preview-route auth middleware for `sign-in`; preview
  access token config + Traefik preview-route auth middleware for `token`) and refuses the
  preview (skipped with that reason). The preview list/detail surfaces the persisted state
  and refusal reason; the fix is to wire route middleware/auth config and later flip the
  evaluation, or set protection to `none`.
- **Preview-scoped secret bindings**: `preview_secret_bindings` is per
  `(serviceId, key)`:
    - `literal` stores the value encrypted in the existing encoded column; views expose only
      `hasValue`; updates without a value keep the stored literal.
    - `environment-variable` stores a `secretRef`; writing it refuses typed (`FleetInvalid`
      naming `secret config (environment variable '<ref>' for service '<id>') was not found`)
      when the referenced variable is not configured for the service/global scope. At deploy
      time runtime resolves it from the effective environment and refuses typed when absent.
    - `platform-secret` is refused typed at write with a reason naming the missing
      `PlatformSecret` store; manual path: use a literal or environment-variable binding.
- **Preview dependency bindings**: `preview_dependency_bindings` is per
  `(serviceId, dependencyKey)` with `mode`, `seed`, `externalUrl`, `linkConfig`. Writes are
  validated against the resolved canonical policy: read-only only allows shared/external;
  production baseline refuses write raised as policy problem; external requires http(s) URL;
  non-external forbids `externalUrl`; seeding only legal on isolated/ephemeral; linkConfig
  keys are env names; dependencyServiceId must exist. Runtime applies stored bindings to
  preview run plans as above.
- **BFF/dashboard wiring**: new fleet contract procedures are implemented in
  `PreviewsController` (all one `requireAuth` + `accessDelegated` middleware) and mirrored
  by the BFF `PreviewsController`/`PreviewsService`. Dashboard:
  `/previews` has a pending approval queue (approve/reject with confirm/reason), detail page
  has protection/access panel, approval panel, operator actions/history, and secret/
  dependency binding panels (sealed value write-only; typed refusals surfaced). Invalidations
  refresh list/detail/actions/access/approvals/bindings; no polling was added.

### 3. Preview operator controls, filters, connection detail sheet, pagination

- **Fleet lifecycle methods** (in `PreviewLifecycleService`):
  `extendPreview(id, hours)`, `retryPreview(id, actorId, opts?)`,
  `redeployPreview(id, actorId)`, `resumePreviewAfterApproval(id, approvalId, actorId)`,
  `triggerPreview({ serviceId, connectionId, pullRequestNumber, headSha, headBranch, baseBranch, pullRequestUrl?, actorId })`
  (plus existing `destroyPreview`). Retry/redeploy/trigger reconstruct the real
  `ParsedPullRequestEvent` from the stored row / linked service + connection, require a
  real git-provider connection and repository coverage, call the same
  trigger/provision/cleanup gateway paths (no fabricated success); force flag skips
  no-change/no-op short circuits for redeploy; refusals are typed (`FleetNotFound` /
  `FleetConflict` / `FleetUnauthorized` / `FleetInvalid`) and surfaced as skipped outcome
  reasons where the lifecycle records them. Extend computes from
  `max(now, current ttlAt)`, refuses destroyed/destroying with `preview_not_extendable`,
  preserves status. Every operator action (plus approve/reject/teardown) is appended to
  `preview_operator_actions` (`action`, `actorId` from auth context, `outcome`
  succeeded/refused/failed, `reason`, non-secret `detail`); ledger write failures are logged
  and never mask the operator result. `remove` now goes through the operator service and
  records teardown.
- **Contracts** (fleet + BFF mirror): list now accepts `limit/offset` (default 50, max 200)
  and returns `{previews, total, limit, offset}`; filters already supported
  provider/status/project/service/connection; new procedures (under `/previews` in BFF):
  `extend` POST `/previews/{id}/extend`, `retry` POST `/previews/{id}/retry`, `redeploy`
  POST `/previews/{id}/redeploy`, `trigger` POST `/previews/trigger/manual`, `approvals` GET
  `/previews/queue/approvals`, `approve`/`reject` POST
  `/previews/queue/approvals/{approvalId}/approve|reject`, `access` GET
  `/previews/{id}/access`, `secretBindings`/`dependencyBindings` GET+POST
  `/previews/bindings/{secrets,dependencies}` (+ `/{id}/remove` POST), `actions` GET
  `/previews/{id}/actions`. Fleet paths carry the `/git-providers` prefix. All contracts
  declare `.errors(standardDomainErrorContracts)`.
- **Repository**: `PullRequestPreviewsStore` gained `offset` paging with deterministic
  `(updatedAt desc, id desc)` order, `count()` with the same filters/joins, and
  `findServiceById` for manual trigger. No fixed 100 remains in the previews list hooks.
- **Dashboard**:
    - `/previews` URL state adds `service`, `connection`, `offset`, `limit`; filters add
      service (from tree state) and connection (from git connections); `Pagination`
      (total/limit/offset) replaces fixed 100; row actions add Redeploy/Retry/Extend (hours
      dialog), header "Trigger preview" form sheet; approval queue section; row connection
      name opens the new connection detail sheet (`useGitConnection` is no longer dead) and
      the sheet shows connection facts + recent previews for that connection.
    - `/previews/[previewId]` adds access panel, approval panel, action history, bindings
      panels, and extend/retry/redeploy actions alongside delete.
    - `useConnectionRepositories` no longer hardcodes 100 (`options?: {page?, limit?}`, default
      limit 50; existing settings callers remain compatible).
    - New copy lives in `apps/dashboard/src/domains/previews/copy.ts` (no new literal
      allowlist entries; no polling).

## Shared-file integration snippets (NOT applied — primary-owned)

### 1. `packages/schema/src/ownership/table-ownership.ts`

Add under `TABLE_OWNERSHIP` near the existing `pull_request_previews`/`preview_status_checks`
entries:

```ts
    // F05: preview approval queue, protection/access state and operator action ledger.
    // Fleet is sole writer; the BFF reads through the fleet contract.
    preview_approvals: 'fleet',
    preview_access_states: 'fleet',
    preview_operator_actions: 'fleet',
```

Add to `SHARED_TABLES` near the `preview_environments` entry:

```ts
    {
        table: 'preview_secret_bindings',
        writer: 'fleet',
        readers: ['runtime'],
        reason: 'F05: fleet owns preview-scoped secret bindings (sealed values / env-var references); runtime reads them when injecting preview environment values and refuses missing required secret config.',
    },
    {
        table: 'preview_dependency_bindings',
        writer: 'fleet',
        readers: ['runtime'],
        reason: 'F05: fleet owns preview dependency bindings; runtime applies stored mode/seed/external-url/link-config overrides to a preview run plan and enforces previews.dependencies.',
    },
```

### 2. `packages/schema/src/service/fleet/index.ts`

The fleet barrel test derives expected tables from ownership/SHARED_TABLES; add beside
the existing preview exports:

```ts
export {
    previewAccessStates,
    previewApprovals,
    previewDependencyBindings,
    previewOperatorActions,
    previewSecretBindings,
} from '../../global/platform/preview-environment'
```

No change is needed to `packages/schema/src/global/platform/index.ts` (it already exports
`* from './preview-environment'`) or to the per-domain contract barrels (fleet
`git-providers/index.ts` and BFF `modules/previews` already wildcard-export these files;
runtime `modules/deployment/index.ts` already does `export * from './previews'`).

### 3. `apps/api/tier/fleet/src/authz-declarations.spec.ts`

The controller audit is dynamic; only the hardcoded count snapshot changes. At the
`['gitProviders', …]` expectation update the comment/count to the 18 preview procedures:

```ts
            // 9 connection procedures + 18 preview procedures + 1 public webhook.
            ['gitProviders', 28],
```

### 4. `apps/dashboard/src/i18n/messages/literal-allowlist.ts`

Remove these three now-obsolete entries (policy warnings moved to `previews/copy.ts`;
the rest of the previews allowlist entries remain valid):

```ts
    { file: "apps/dashboard/src/domains/previews/components/inherited-summary.tsx", literal: "Advisory — not enforced by the preview engine. These are the stored values, not guarantees.", reason: "Residual English copy not yet extracted to the en/de catalogue; extract it, do not add new entries." },
    { file: "apps/dashboard/src/domains/previews/components/policy-editor.tsx", literal: "Stored, but not enforced by the preview engine", reason: "Residual English copy not yet extracted to the en/de catalogue; extract it, do not add new entries." },
    { file: "apps/dashboard/src/domains/previews/components/policy-editor.tsx", literal: "These settings are stored for the preview policy, but the preview engine does not enforce them yet. Do not rely on them as a security boundary.", reason: "Residual English copy not yet extracted to the en/de catalogue; extract it, do not add new entries." },
```

### 5. Build / type declarations (primary only)

`@deployer/schema` and `@deployer/runtime-contracts` package `dist/types` are stale after the
new schema exports and canonical policy exports. Rebuild types in the primary's normal
integration pass (workers did not run tsc/build/turbo per rules) so app `bun check` clears
the `TS2305` stale-export errors listed under validation below.

### 6. Optional out-of-scope dashboard mounts (not required for the feature)

The connection detail sheet is reachable from `/previews` (row connection button / selected
connection). If the primary also wants it from
`apps/dashboard/src/app/(app)/settings/integrations/git/page.tsx` (not in F05's owned paths),
add a row action `"Details"` opening:

```tsx
import { ConnectionDetailSheet } from '@/domains/previews/git-connections/components/connection-detail-sheet'

const [detail, setDetail] = useState<GitProviderConnection | null>(null)

// row actions: { label: 'Details', onSelect: () => { setDetail(connection) } }
{
    detail === null ? null : (
        <ConnectionDetailSheet
            connectionId={detail.id}
            open
            onClose={() => {
                setDetail(null)
            }}
        />
    )
}
```

Similarly `repositories-sheet.tsx` can pass `{ page, limit: 50 }` to
`useConnectionRepositories(id, true, { page, limit: 50 })` and call the existing
`Pagination` if repository paging is wanted there; the hook now supports it.

## Degraded paths / limits (honest)

- **Preview route protection (`sign-in`, `token`)**: persisted state exists and the preview
  is refused with a typed reason naming the missing auth provider config/Traefik route auth
  middleware; no preview is reported protected. Manual path: keep/choose
  `previews.protection = 'none'` until route auth middleware is wired, then the gate can be
  extended to enforce it.
- **`platform-secret` binding source**: refused at write naming the missing `PlatformSecret`
  store; use `literal` (sealed) or `environment-variable` (must exist; runtime refuses
  missing required values naming the secret config).
- **Trigger condition fields**: server evaluator only sees fields present on the event
  (event, branch, baseBranch, draft, fork, repo, prNumber, commit); rules matching title,
  author, team, labels, paths or comments never match server-side (fail closed). Use manual
  trigger or simpler rules.
- **Secrets policy granularity in runtime**: runtime has flat env maps, so
  `preview-scoped` and `none` both withhold the whole baseline; preview environment's own
  variables (and bindings for `preview-scoped`) remain. `inherit-baseline` is refused for a
  production baseline.
- **Dependencies/provides enforcement on preview runs**: applied when the service has an
  explicit group `previews.*` policy; legacy projects with no preview policy keep their
  previous run-plan behaviour. `previews.dependencies=read-only` refuses staging/owned
  dependency modes; direct single-service PR previews still get policy enabled/TTL/cap
  enforcement through fleet and runtime enabled/secrets/binding enforcement.
- **Approval queue**: approving resumes provisioning synchronously in the request; the
  returned outcome is whatever the lifecycle settled (queued/provisioning/ready/failed/
  skipped) — a failure is not hidden. Reject marks the preview skipped and attempts to
  publish a failure status check; a provider status failure is logged, not faked.

## Files changed

Schema/migrations/contracts:

- `packages/schema/src/global/platform/preview-environment.ts`
- `packages/schema/migrations/global/20261216001200_0251_preview_protection_approvals/migration.sql`
- `packages/schema/migrations/global/20261216001300_0252_preview_scoped_resources/migration.sql`
- `packages/schema/migrations/global/20261216001400_0253_preview_operator_actions/migration.sql`
- `packages/contracts/runtime/modules/deployment/previews.ts`
- `packages/contracts/fleet/modules/git-providers/schema.ts`
- `packages/contracts/fleet/modules/git-providers/previews.ts`
- `packages/contracts/bff/modules/previews/previews.ts`

Fleet:

- `apps/api/tier/fleet/src/modules/previews/preview-policy.service.ts` (+ `.spec.ts`)
- `apps/api/tier/fleet/src/modules/previews/preview-policy.spec.ts`
- `apps/api/tier/fleet/src/modules/previews/preview-admission.gate.ts`
- `apps/api/tier/fleet/src/modules/previews/preview-admission.service.ts` (+ `.spec.ts`)
- `apps/api/tier/fleet/src/modules/previews/preview-protection.service.ts`
- `apps/api/tier/fleet/src/modules/previews/preview-binding.service.ts` (+ `.spec.ts`)
- `apps/api/tier/fleet/src/modules/previews/preview-operator.service.ts` (+ `.spec.ts`)
- `apps/api/tier/fleet/src/modules/providers/code/github/repositories/preview-environment.repository.ts`
- `apps/api/tier/fleet/src/modules/providers/code/github/services/preview-provisioning/preview-provisioning.service.ts` (+ `.spec.ts`)
- `apps/api/tier/fleet/src/modules/git-providers/previews/services/preview-lifecycle/preview-lifecycle.service.ts` (+ `.spec.ts`)
- `apps/api/tier/fleet/src/modules/git-providers/previews/repositories/pull-request-previews.repository.ts`
- `apps/api/tier/fleet/src/modules/git-providers/previews/controllers/previews.controller.ts`
- `apps/api/tier/fleet/src/modules/git-providers/previews/previews.module.ts`

Runtime:

- `apps/api/tier/runtime/src/modules/deployment/services/preview-environment/preview-environment.policy.ts` (+ `.spec.ts`)
- `apps/api/tier/runtime/src/modules/deployment/services/preview-run/preview-run.plan.ts` (+ `.spec.ts`)
- `apps/api/tier/runtime/src/modules/deployment/repositories/deployment.repository.ts`
- `apps/api/tier/runtime/src/modules/deployment/services/deployment/deployment.service.ts`

BFF:

- `apps/api/tier/bff/src/modules/previews/controllers/previews.controller.ts`
- `apps/api/tier/bff/src/modules/previews/services/previews.service.ts`
- `apps/api/tier/bff/src/modules/previews/services/previews.service.spec.ts`

Dashboard:

- `apps/dashboard/src/domains/previews/copy.ts`
- `apps/dashboard/src/domains/previews/endpoints.ts`
- `apps/dashboard/src/domains/previews/invalidations.ts`
- `apps/dashboard/src/domains/previews/pr-previews/hooks.ts`
- `apps/dashboard/src/domains/previews/pr-previews/model.ts` (+ `model.spec.ts`)
- `apps/dashboard/src/domains/previews/git-connections/hooks.ts`
- `apps/dashboard/src/domains/previews/git-connections/components/connection-detail-sheet.tsx`
- `apps/dashboard/src/domains/previews/components/{preview-extend-sheet,preview-approval-actions,preview-access-panel,preview-approval-panel,preview-action-history-panel,preview-bindings-panels}.tsx`
- `apps/dashboard/src/domains/previews/components/{policy-editor,inherited-summary}.tsx`
- `apps/dashboard/src/app/(app)/previews/page.tsx`
- `apps/dashboard/src/app/(app)/previews/route.info.ts`
- `apps/dashboard/src/app/(app)/previews/[previewId]/page.tsx`
- `apps/dashboard/src/app/(app)/previews/_components/previews-filters.tsx`
- `apps/dashboard/src/app/(app)/previews/_components/preview-approval-queue.tsx`
- `apps/dashboard/src/app/(app)/previews/_components/preview-trigger-sheet.tsx`

Docs:

- `docs/feature-wave/F05-integration.md` (this file)

## Commands actually run (manager)

- `cd packages/schema && bun --bun vitest run src/global-migrations.spec.ts` → **1 file, 4 tests passed**
- `cd apps/api/tier/fleet && bun --bun vitest run src/modules/previews src/modules/git-providers/previews/services/preview-lifecycle src/modules/git-providers/previews/services/preview-ttl src/modules/git-providers/previews/services/preview-status src/modules/git-providers/previews/services/preview-event src/modules/providers/code/github/services/preview-provisioning src/modules/providers/code/github/services/preview-ttl-cleanup` → **12 files, 125 tests passed**
- `cd apps/api/tier/runtime && bun --bun vitest run src/modules/deployment/services/preview-environment src/modules/deployment/services/preview-run` → **2 files, 22 tests passed**
- `cd apps/api/tier/bff && bun --bun vitest run src/modules/previews` → **2 files, 23 tests passed**
- `cd apps/dashboard && bun --bun vitest run src/domains/previews` → **3 files, 44 tests passed**
- `bun --bun scripts/check-contract-errors.ts` → **OK: all 1837 contract procedures declare `.errors()`**
- `bun --bun scripts/check-access-requirements.ts` → **OK: every served procedure declares exactly one access middleware (47 legacy procedure(s) in 4 controller(s) excepted)**
- `bun --bun scripts/check-dashboard-polling.ts` → **PASS: no new dashboard polling (3 legacy refetchInterval sites, 2 approved setInterval sites)**
- `bun --bun scripts/check-module-claims.ts` → **OK**
- `bun --bun scripts/check-effect-runtime.ts` → **OK**
- `bun --bun scripts/check-di-graph.ts` → **PASS (DI_GATE=all)**
- `bun --bun scripts/check-contract-implementations.ts` → **FAIL (pre-existing/unrelated duplicate contract constants for runbook/secretRotation; not F05)**
- `bun x prettier --check <all 53 touched TS/TSX files>` → **All matched files use Prettier code style** (one `route.info.ts` formatting fix applied)
- `bun check --no-script --no-follow-imports <53 touched files>` → **76 errors in 19 files**: 49 `TS2305` stale `dist/types` missing new schema/runtime-contract exports, plus baseline `TS2345`/`TS2307`/`TS2366` package-resolution/Effect-unknown errors; no distinct F05 source error surfaced before the stale package declarations are rebuilt.
- `cd packages/schema && bun --bun vitest run src/__tests__/service-barrels.spec.ts` → **blocked**: fails to resolve `@deployer/contracts-common` in this worktree before running (pre-existing); expected to fail until snippet 2 is applied.
- `cd apps/api/tier/fleet && bun --bun vitest run src/authz-declarations.spec.ts` → **4 passed, 1 failed** only on `['gitProviders', 13]` vs actual `28` (snippet 3).
- `cd apps/dashboard && bun --bun vitest run src/i18n/messages/coverage.spec.ts` → no unlisted literals in owned preview TSX; fails on the three stale preview allowlist entries (snippet 4) plus unrelated F04 fleet literal copy entries in the shared tree.

## Expected failures until snippets 1–4 are applied

- `packages/schema/src/ownership/table-ownership.spec.ts` / `service-barrels.spec.ts` — five unclaimed tables and missing fleet barrel exports.
- `apps/api/tier/fleet/src/authz-declarations.spec.ts` — gitProviders count 13 → 28.
- `apps/dashboard/src/i18n/messages/coverage.spec.ts` — three stale preview allowlist entries.

## Blockers

None for the owned slices. Primary must apply snippets 1–5 (ownership + shared tables +
fleet barrel + authz count + allowlist cleanup, then rebuild package types). Commit plan:
none (workers and manager do not commit or push).
