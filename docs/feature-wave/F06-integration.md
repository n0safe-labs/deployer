# F06 integration — runbook console, secret-rotation console, alert/incident → runbook dispatch

Bundle: **F06** (feature 1 runbook BFF + dashboard; feature 2 secret-rotation BFF +
dashboard with step-up reveal; feature 3 signed alert/incident → runbook system
trigger wiring).

Worktree: `/Users/mathis/.local/share/opencode/worktree/fwave`, branch `fwave`, HEAD includes
F00 roadmap. No worker or manager committed or pushed. Other managers' files were not touched.

Migration slots claimed: **0254, 0255, 0256 — none used**. Existing schema (`runbooks`,
`runbook_actions`, `runbook_runs`, `runbook_action_runs`, `runbook_approvals`,
`runbook_events`, `secret_rotation_policies`, `secret_leases`, `secret_rotation_runs`,
`secret_rotation_state`) already covers runs, dedupe keys, reveal ledger and scheduler state.
No new tables, no schema barrel or `table-ownership.ts` claims are needed.

## What is real

### 1. Runbook BFF + dashboard console

- **BFF contract** `packages/contracts/bff/modules/runbooks/runbooks.ts`:
    - Re-exports the runtime runbook schemas/types and exposes all browser procedures:
      `bffRunbookListContract` (`GET /runbooks`), `bffRunbookGetContract`
      (`GET /runbooks/{id}`), `bffRunbookCreateContract` (`POST /runbooks`),
      `bffRunbookUpdateContract` (`PATCH /runbooks/{id}`),
      `bffRunbookDeleteContract` (`DELETE /runbooks/{id}`),
      `bffRunbookListActionsContract` (`GET /runbooks/{id}/actions`),
      `bffRunbookReplaceActionsContract` (`PUT /runbooks/{id}/actions`),
      `bffRunbookTriggerContract` (`POST /runbooks/{id}/run`),
      `bffRunbookApproveContract` (`POST /runbooks/{id}/runs/{runId}/approve`),
      `bffRunbookRejectContract` (`POST /runbooks/{id}/runs/{runId}/reject`),
      `bffRunbookListRunsContract` (`GET /runbooks/{id}/runs`),
      `bffRunbookGetRunContract` (`GET /runbooks/{id}/runs/{runId}`),
      `bffRunbookCancelContract` (`POST /runbooks/{id}/runs/{runId}/cancel`).
    - Composed router `runbooksContract` (mounted as `bffContract.runbooks`).
    - `systemTrigger` / `system-dispatch` are **not** exposed to the browser.
    - Every procedure declares `standardDomainErrorContracts`.
- **BFF module** `apps/api/tier/bff/src/modules/runbooks/**`:
    - `RunbooksController`: `requireAuth()` → `requirePlatformRole(['superAdmin','admin','operator'])`
      → one access middleware `accessDelegated(...)` per procedure. Mirrors the runtime
      role gate; the runtime service also enforces project/service access, approval
      membership, expiry, optimistic row version, dry-run, retries and typed refusals.
    - `RunbooksService`: forwards every input/result through `ServiceClientRegistry.effectFor('runtime',
runbookContract)`; runtime typed errors (`RuntimeNotFound`, `RuntimeConflict`,
      `RuntimeForbidden`, `RuntimeInvalid`) propagate unchanged (no fake success).
    - Explicit platform audit on every mutation: `runbook.created`, `runbook.updated`,
      `runbook.deleted`, `runbook.actions-replaced`, `runbook.triggered`,
      `runbook.approved`, `runbook.rejected`, `runbook.cancelled`, via
      `PlatformAuditService.recordQuietly` with safe bounded summaries/metadata. Action
      configs, commands, webhook headers/bodies and outputs are never put in audit rows
      (runtime reads already redact action configs).
    - Specs: `runbooks.service.spec.ts`, `runbooks.controller.spec.ts`,
      `runbooks.module.requirements.spec.ts` (11 tests).
- **Dashboard** `apps/dashboard/src/domains/runbooks/**` and
  `apps/dashboard/src/app/(app)/runbooks/**`:
    - Routes: `/runbooks` catalogue (trigger filter, warning badges, load more/limit,
      create), `/runbooks/[id]` detail/editor (metadata + schedule/alert/incident trigger
      config, approval/approver fields, retry/timeout/dry-run, ordered action editor with
      add/remove/reorder and per-kind config, optimistic `expectedRowVersion`, stale
      conflict display, warning display, actions list), `/runbooks/[id]/runs/[runId]` run
      detail (run status/trigger/dry-run/actor/summary counts, approval panel with
      approve/reject/comment, action-run outcomes including `unsupported`/timeouts/attempts,
      events timeline).
    - Actions: manual trigger with dry-run toggle, approve/reject with typed errors,
      cancel active runs, manual refresh/refetch, query invalidation on mutations; no
      polling. All user-facing copy lives in `domains/runbooks/copy.ts` (no i18n catalog
      or literal-allowlist changes).
    - Pure model tests `domains/runbooks/model.spec.ts` (19 tests): statuses/tones,
      approval gating/expiry, unsupported-never-green, action config redaction/secret
      hiding, ordered action validation, rowVersion/stale conflict handling.
    - Permission/role refusals are displayed from server responses; `accessDelegated`
      remains the access declaration.

### 2. Secret-rotation BFF + dashboard console

- **BFF contract** `packages/contracts/bff/modules/secret-rotation/secret-rotation.ts`:
    - Re-exports the runtime rotation schemas/types under the `/secret-rotation` OpenAPI
      prefix and exposes `bffSecretRotationListContract`, `bffSecretRotationCreateContract`,
      `bffSecretRotationGetContract`, `bffSecretRotationUpdateContract`,
      `bffSecretRotationDeleteContract`, `bffSecretRotationRotateNowContract`,
      `bffSecretRotationListRunsContract`, `bffSecretRotationListLeasesContract`,
      `bffSecretRotationRevealContract`, `bffSecretRotationHealthContract`; router
      `bffSecretRotationContract` (mounted as `bffContract.secretRotation`).
    - `health` is a zero-input GET `route(...)` with `.input(z.object({}))`.
- **BFF module** `apps/api/tier/bff/src/modules/secret-rotation/**`:
    - `SecretRotationController`: management procedures require
      `superAdmin/admin/operator`; `reveal` requires `superAdmin/admin`; every procedure
      has exactly one access middleware `accessDelegated(...)`; auth/role middleware are
      `requireAuth`/`requirePlatformRole`.
    - `SecretRotationService`: forwards policies/leases/runs/health/rotate-now/reveal to
      runtime via `ServiceClientRegistry.effectFor('runtime', secretRotationContract)`.
    - **Step-up reveal gate**: before calling runtime `leases.reveal`, calls identity
      `stepUpContract.status({})`; if `critical !== true` fails typed
      `SecretRotationStepUpRequired` (`forbidden`, 403, message “Revealing a rotated
      credential needs a passkey step-up. Verify your identity and retry.”); if identity
      status call fails/defects fails typed `SecretRotationStepUpUnavailable`
      (`dependency_missing`, 424, names identity/step-up dependency). Runtime still
      enforces reveal role, one-time conditional update and second-reveal refusal.
    - **Platform audit**: every mutation (`secret_rotation.policy.created`,
      `...updated`, `...deleted`, `...rotated`) and every successful reveal
      (`secret_rotation.lease.revealed`) recorded via `PlatformAuditService.recordQuietly`
      with only name/targetKind/status/runId/leaseId/path metadata. The credential,
      raw targetRef values and secret material never enter summaries, metadata, logs,
      URLs or query caches.
    - Typed errors file `secret-rotation.errors.ts`; specs cover forwarding, audit
      payloads without secrets, step-up required/unavailable, reveal audit and runtime
      typed failure propagation (16 tests).
- **Dashboard** `apps/dashboard/src/domains/secret-rotation/**` and
  `apps/dashboard/src/app/(app)/security/secret-rotation/**`:
    - Route `/security/secret-rotation`: scheduler health panel (`healthy`/`stale`/
      `never_ran` from server only, reason, overdue/stale policy counts, lastSuccessAt,
      lease owner/expiry, grace), filtered policy list with server `total` pagination,
      create/edit policy sheet (target kind + per-kind targetRef fields, interval, lease
      TTL, enabled, optimistic `rowVersion` conflict, edit-without-target-change),
      pause/resume via update enabled, delete confirm, rotate-now mutation showing real
      run status/error (unsupported/failed never green), policy detail with lease ledger
      (status, expiresAt, `hasCredential`, `revealedAt`, `lastError`) and run ledger
      (status/attempt/error/detail), manual refresh/refetch and invalidation, no polling.
    - Provider credential policies are explicitly presented as unsupported/manual path;
      unsupported policy status/reason rendered as a fault, never as working rotation.
    - Reveal dialog is offered only when `hasCredential && revealedAt === null`; shows
      step-up state via `StepUpNotice`, requires step-up, displays the credential once in
      a dialog from mutation state (`gcTime: 0`, reset on close; no toast/cache/invalidation
      carrying the value), and renders typed step-up required/unavailable and second-reveal
      errors visibly.
    - Copy lives in `domains/secret-rotation/copy.ts`; pure model tests
      `domains/secret-rotation/model.spec.ts` (15 tests) cover status tones, form/targetRef
      validation, unsupported messaging and no-credential-in-summary rules.

### 3. Alert/incident dispatcher → runbook `systemTrigger` wiring

- **Runtime signed fan-out seam**:
    - Contract `packages/contracts/runtime/modules/automation.ts` adds
      `runbookSystemDispatchBodySchema`, `runbookSystemDispatchResultSchema` and
      `runbookSystemDispatchContract` — `POST /runbooks/system-dispatch`, body
      `{ trigger: 'alert'|'incident', dedupeKey, reason, eventType?, projectId?, serviceId?, organizationId? }`,
      output `{ matched, runs: runbookRun[], failures: [{ runbookId, reason }] }`; mounted
      on `runbookContract.dispatchSystem`.
    - Runtime controller procedure uses `requireSystemActor('runtime')` (signed claim,
      audience `runtime`) + `accessDelegated(PEER_REASON)` (one access middleware).
    - `RunbookRepository.listEnabledByTriggerDedupe({ triggerKind, dedupeKey, organizationId? })`
      selects enabled runbooks whose `triggerConfig->>'dedupeKey'` equals the key (bounded
      50); no wildcard matching — a runbook without the configured dedupeKey never matches.
    - `RunbookService.dispatchSystem` calls existing `triggerSystem` per match with the
      same dedupe key, isolating failures (`failureReasonOf`), preserving existing
      `runbook_runs` persistence, active-run dedupe (existing run returned + `runbook.trigger-deduped`
      event) and `runbook_events` audit (`runbook.triggered`/`runbook.trigger-deduped` with
      system actor `system:alert-dispatcher`). Zero matches returns `{ matched: 0, runs: [], failures: [] }`
      as an honest no-op; no run is fabricated. Tests in `runbook.service.spec.ts` /
      `runbooks.module.spec.ts` cover matching by trigger kind/key/org, dedupe, zero
      matches and failure isolation.
- **Shared notification dispatcher hook**:
    - `apps/api/shared/src/core/modules/notifications/dispatcher/dispatcher.ts` exports
      `RunbookIncidentTrigger` hook type and adds optional 8th constructor arg
      `triggerRunbooks: RunbookIncidentTrigger | null = null` (existing callers unchanged).
    - In `dispatchMessage`, after maintenance/silence suppression checks and only for
      non-recovery messages with at least one accepting channel where at least one channel
      has no open incident for `message.resourceKey`, invokes the hook once with
      `{ trigger: eventType starts 'incident.' ? 'incident' : 'alert', dedupeKey: resourceKey,
reason: bounded title:body, eventType, eventId, projectId, serviceId }`. Hook
      failures/defects are logged and never fail alert delivery. Recovery events and
      already-open incidents do not re-trigger. Specs added (dispatcher suite 38 tests).
- **BFF signed trigger client**:
    - `apps/api/tier/bff/src/modules/alerts/services/runbook-trigger.client.ts`
      (`RunbookTriggerClient`) reads `PlatformSecret`, signs
      `signSystemActorClaim({ source: 'bff-alert-dispatcher', deliveryId: eventId, aud: 'runtime' }, secret)`
      and calls `runbookSystemDispatchContract.dispatchSystem` on `runtime` with header
      `x-deployer-system-actor` through `ServiceClient.clientForWithHeaders`. Missing
      platform secret, signing failure, transport/refusal error are warned and skipped
      (no fake trigger); failures from runtime result are logged. Spec verifies signed
      claim with `verifySystemActorClaim(token, secret, 'runtime')`, body/header, secret
      absence, null scope omission, missing-secret skip and refusal handling.
    - `apps/api/tier/bff/src/modules/alerts/alerts.module.ts` provides
      `RunbookTriggerClient` and injects `PlatformSecret`, passing the hook as the 8th
      `NotificationDispatcher.live` argument, so the BFF alert evaluator's real metric
      and platform alert dispatches open incidents and trigger matching runbooks.

## Tables, slots and ownership

- **No migrations created** in slots 0254/0255/0256; no new schema files; no
  `table-ownership.ts` edits. All tables used are existing runtime-owned tables
  (`runbooks`, `runbook_actions`, `runbook_runs`, `runbook_action_runs`,
  `runbook_approvals`, `runbook_events`, `secret_rotation_policies`, `secret_leases`,
  `secret_rotation_runs`, `secret_rotation_state`) plus existing `platform_audit_events`
  and `runbook_events` for audit.

## Shared-file snippets (primary only; NOT edited by F06)

### 1. `packages/contracts/bff/index.ts`

Add imports:

```ts
import { runbooksContract } from './modules/runbooks/runbooks'
import { bffSecretRotationContract } from './modules/secret-rotation/secret-rotation'
```

Add to `type BffContractShape`:

```ts
runbooks: typeof runbooksContract
secretRotation: typeof bffSecretRotationContract
```

Add to the `bffContract = oc.router({ ... })` object:

```ts
    runbooks: runbooksContract,
    secretRotation: bffSecretRotationContract,
```

Add to the bottom `export *` list:

```ts
export * from './modules/runbooks/runbooks'
export * from './modules/secret-rotation/secret-rotation'
```

No `packages/contracts/bff/package.json` edit is needed for the controllers: imports use
the package's existing `./*` subpath wildcard (`@deployer/bff-contracts/modules/...`).

### 2. `apps/api/tier/bff/src/bff.module.ts`

```ts
import { RunbooksModule } from './modules/runbooks/runbooks.module'
import { SecretRotationModule } from './modules/secret-rotation/secret-rotation.module'
```

Add both to the `imports` array in the `// ── SCREENS ──` block (near `SchedulesModule` /
`AlertsModule`):

```ts
        RunbooksModule,
        SecretRotationModule,
```

### 3. `packages/contracts/bff/modules/zero-input-get.spec.ts`

Add import:

```ts
import { bffSecretRotationHealthContract } from './secret-rotation/secret-rotation'
```

and entry to the zero-input GET table:

```ts
    {
        name: 'bffSecretRotationHealthContract GET /health',
        contract: bffSecretRotationHealthContract,
    },
```

### 4. `apps/api/tier/bff/src/modules/platform-audit/platform-audit.mapper.ts`

Add rules before the end of `RULES` (action names match the explicit service audit
actions; `idFromResult` and `group` are the file's existing helpers):

```ts
    // ── Runbooks ────────────────────────────────────────────────────────────
    {
        method: 'POST',
        pattern: /^\/runbooks$/,
        action: 'runbook.created',
        resourceType: 'runbook',
        summary: 'Created a runbook',
        ids: (_g, result) => {
            const row =
                result !== null && typeof result === 'object'
                    ? (result as Record<string, unknown>)
                    : null
            return {
                resourceId: idFromResult(result),
                projectId:
                    typeof row?.projectId === 'string' ? row.projectId : null,
                serviceId:
                    typeof row?.serviceId === 'string' ? row.serviceId : null,
            }
        },
    },
    {
        method: 'PATCH',
        pattern: /^\/runbooks\/(?<runbookId>[^/]+)$/,
        action: 'runbook.updated',
        resourceType: 'runbook',
        summary: 'Changed a runbook',
        ids: (g) => ({ resourceId: group(g, 'runbookId') }),
    },
    {
        method: 'DELETE',
        pattern: /^\/runbooks\/(?<runbookId>[^/]+)$/,
        action: 'runbook.deleted',
        resourceType: 'runbook',
        summary: 'Deleted a runbook',
        ids: (g) => ({ resourceId: group(g, 'runbookId') }),
    },
    {
        method: 'PUT',
        pattern: /^\/runbooks\/(?<runbookId>[^/]+)\/actions$/,
        action: 'runbook.actions-replaced',
        resourceType: 'runbook',
        summary: 'Replaced a runbook’s actions',
        ids: (g) => ({ resourceId: group(g, 'runbookId') }),
    },
    {
        method: 'POST',
        pattern: /^\/runbooks\/(?<runbookId>[^/]+)\/run$/,
        action: 'runbook.triggered',
        resourceType: 'runbook',
        summary: 'Triggered a runbook',
        ids: (g) => ({ resourceId: group(g, 'runbookId') }),
    },
    {
        method: 'POST',
        pattern: /^\/runbooks\/(?<runbookId>[^/]+)\/runs\/(?<runId>[^/]+)\/approve$/,
        action: 'runbook.approved',
        resourceType: 'runbook',
        summary: 'Approved a runbook run',
        ids: (g) => ({ resourceId: group(g, 'runbookId') }),
    },
    {
        method: 'POST',
        pattern: /^\/runbooks\/(?<runbookId>[^/]+)\/runs\/(?<runId>[^/]+)\/reject$/,
        action: 'runbook.rejected',
        resourceType: 'runbook',
        summary: 'Rejected a runbook run',
        ids: (g) => ({ resourceId: group(g, 'runbookId') }),
    },
    {
        method: 'POST',
        pattern: /^\/runbooks\/(?<runbookId>[^/]+)\/runs\/(?<runId>[^/]+)\/cancel$/,
        action: 'runbook.cancelled',
        resourceType: 'runbook',
        summary: 'Cancelled a runbook run',
        ids: (g) => ({ resourceId: group(g, 'runbookId') }),
    },
    // ── Secret rotation ──────────────────────────────────────────────────────
    {
        method: 'POST',
        pattern: /^\/secret-rotation\/policies$/,
        action: 'secret_rotation.policy.created',
        resourceType: 'secret_rotation_policy',
        summary: 'Created a secret rotation policy',
        ids: (_g, result) => ({ resourceId: idFromResult(result) }),
    },
    {
        method: 'PATCH',
        pattern: /^\/secret-rotation\/policies\/(?<policyId>[^/]+)$/,
        action: 'secret_rotation.policy.updated',
        resourceType: 'secret_rotation_policy',
        summary: 'Updated a secret rotation policy',
        ids: (g) => ({ resourceId: group(g, 'policyId') }),
    },
    {
        method: 'DELETE',
        pattern: /^\/secret-rotation\/policies\/(?<policyId>[^/]+)$/,
        action: 'secret_rotation.policy.deleted',
        resourceType: 'secret_rotation_policy',
        summary: 'Deleted a secret rotation policy',
        ids: (g) => ({ resourceId: group(g, 'policyId') }),
    },
    {
        method: 'POST',
        pattern: /^\/secret-rotation\/policies\/(?<policyId>[^/]+)\/rotate-now$/,
        action: 'secret_rotation.policy.rotated',
        resourceType: 'secret_rotation_policy',
        summary: 'Triggered a secret rotation run',
        ids: (g) => ({ resourceId: group(g, 'policyId') }),
    },
    {
        method: 'POST',
        pattern: /^\/secret-rotation\/leases\/(?<leaseId>[^/]+)\/reveal$/,
        action: 'secret_rotation.lease.revealed',
        resourceType: 'secret_lease',
        summary: 'Revealed the one-time credential of a secret lease',
        ids: (g) => ({ resourceId: group(g, 'leaseId') }),
    },
```

Add to `isExplicitlyRecorded`:

```ts
// The runbook and secret-rotation services write their own named events
// (ids/names/statuses only, never action config, credentials or targetRef).
if (upper === 'POST' && normalized === '/runbooks') return true
if (
    (upper === 'PATCH' || upper === 'DELETE') &&
    /^\/runbooks\/[^/]+$/.test(normalized)
)
    return true
if (upper === 'PUT' && /^\/runbooks\/[^/]+\/actions$/.test(normalized))
    return true
if (upper === 'POST' && /^\/runbooks\/[^/]+\/run$/.test(normalized)) return true
if (
    upper === 'POST' &&
    /^\/runbooks\/[^/]+\/runs\/[^/]+\/(?:approve|reject|cancel)$/.test(
        normalized
    )
)
    return true
if (
    (upper === 'POST' || upper === 'PATCH' || upper === 'DELETE') &&
    normalized.startsWith('/secret-rotation/')
) {
    return true
}
```

### 5. Dashboard routes — `apps/dashboard/src/routes/index.ts`

Regenerate:

```sh
cd apps/dashboard && bun --bun scripts/run-declarative-routing.ts build
```

or add the generated route builders for:

- `apps/dashboard/src/app/(app)/runbooks/route.info.ts` (`Runbooks`)
- `apps/dashboard/src/app/(app)/runbooks/[id]/route.info.ts` (`RunbookDetail`)
- `apps/dashboard/src/app/(app)/runbooks/[id]/runs/[runId]/route.info.ts` (`RunbookRunDetail`)
- `apps/dashboard/src/app/(app)/security/secret-rotation/route.info.ts` (`SecuritySecretRotation`)

Manual equivalent shape (generator derives import/export names from paths):

```ts
import * as RunbooksRoute from '@/app/(app)/runbooks/route.info'
import * as RunbooksIdRoute from '@/app/(app)/runbooks/[id]/route.info'
import * as RunbooksIdRunsRunIdRoute from '@/app/(app)/runbooks/[id]/runs/[runId]/route.info'
import * as SecuritySecretRotationRoute from '@/app/(app)/security/secret-rotation/route.info'

export const Runbooks = makeRoute(
    '/runbooks',
    { ...defaultInfo, ...RunbooksRoute.Route },
    { page: RunbooksRoute.page, layout: RunbooksRoute.layout }
)
export const RunbooksId = makeRoute(
    '/runbooks/[id]',
    { ...defaultInfo, ...RunbooksIdRoute.Route },
    { page: RunbooksIdRoute.page, layout: RunbooksIdRoute.layout }
)
export const RunbooksIdRunsRunId = makeRoute(
    '/runbooks/[id]/runs/[runId]',
    { ...defaultInfo, ...RunbooksIdRunsRunIdRoute.Route },
    {
        page: RunbooksIdRunsRunIdRoute.page,
        layout: RunbooksIdRunsRunIdRoute.layout,
    }
)
export const SecuritySecretRotation = makeRoute(
    '/security/secret-rotation',
    { ...defaultInfo, ...SecuritySecretRotationRoute.Route },
    {
        page: SecuritySecretRotationRoute.page,
        layout: SecuritySecretRotationRoute.layout,
    }
)
```

Optional nav (requires excluded en/de catalog keys):

```ts
import { Runbooks, SecuritySecretRotation } from '@/routes'
// WORK array
{ href: Runbooks(), labelKey: 'nav.runbooks', icon: Workflow, descriptionKey: 'nav.runbooks.description' }
// ADMIN or DEEP_LINKS
{ href: SecuritySecretRotation(), labelKey: 'nav.secretRotation', icon: KeyRound, descriptionKey: 'nav.secretRotation.description' }
```

Add both `en.ts` and `de.ts` keys if nav entries are applied. New pages use literal
`/runbooks` paths until the registry is regenerated; no shell/layout/settings-areas
files were edited (the `/security/secret-rotation` route is not under settings).

### 6. OpenAPI snapshot (not edited)

`apps/api/tier/bff/src/orpc/openapi/snapshot-v1.json` is shared and intentionally not
edited. After all F-wave bundles merge, regenerate:

```sh
bun scripts/generate-openapi.ts
```

## Degraded paths accepted

- **Runbook dispatch matching** requires exact `triggerConfig.dedupeKey` equality with
  the alert/incident `resourceKey`; no wildcard, no fallback to all runbooks. Runbooks
  without a configured dedupe key are never matched. No match returns an honest empty
  result, never a fabricated run.
- **Dedupe semantics** use the existing runtime active-run dedupe (`pending_approval`,
  `queued`, `running`); a settled run can be triggered again for the same key. No new
  durable delivery ledger was added (no migration used). `runbook_events` records the
  deduped/triggered audit rows.
- **Dispatcher wiring scope**: the shared `NotificationDispatcher` hook is wired in the
  BFF alerts module (the alert evaluator's metric and platform alert path, including
  incident opening and recovery exclusion). The shared `NotificationsModule` outbox
  consumer used by identity is not wired to a runbook client (avoiding a second
  consumer / cross-service secret dependency); its dispatcher remains hookless.
  Maintenance/silence-suppressed alerts and already-open incidents do not trigger
  runbooks.
- **BFF alert output**: alert/incident dispatch runs asynchronously from a background
  evaluator fiber with a signed `aud:'runtime'` system claim; no `organizationId` is
  carried (alert resources have no org column), so matching relies on globally unique
  `resourceKey` / configured dedupe keys. Runtime dispatch accepts and tests an optional
  `organizationId` filter for future callers.
- **Missing platform secret** in the BFF alert process: runbook trigger is skipped with
  a warning; alert delivery still succeeds — no unsigned/fake trigger.
- **Secrets**: runbook action configs are redacted by runtime reads; BFF audit rows
  carry only ids/names/statuses, never configs/commands/outputs. Secret-rotation reveal
  returns the credential once; BFF audits only leaseId/path, logs nothing, and keeps the
  credential out of query cache/invalidation/toasts (dialog-local state, `gcTime: 0`).
- **Step-up unavailable**: reveal refuses with typed `SecretRotationStepUpUnavailable`
  (424) when identity cannot be reached; `SecretRotationStepUpRequired` (403) when the
  session does not have a critical passkey step-up. Runtime still enforces role and
  one-time reveal.
- **Unsupported targets**: provider credentials remain terminal `unsupported` policies
  with `unsupportedReason`; Redis managed databases remain unsupported; unsupported
  runbook actions remain persisted `unsupported` outcomes. UI renders them as faults /
  manual paths, never as success.
- **Stale contract type dist**: `packages/contracts/runtime` `dist/types` is stale for
  the new `runbookSystemDispatchContract`; runtime controller and BFF alert client
  `bun check` show TS2305 until workspace types are rebuilt (no build-type run per F00).
  Targeted vitest resolves source and passes.

## Commands actually run

All from `/Users/mathis/.local/share/opencode/worktree/fwave` unless shown.

| Command                                                                                                                                                                                                             | Result                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cd apps/api/tier/runtime && bun x vitest run src/modules/automation/runbooks src/contract-surface.spec.ts`                                                                                                         | `Test Files 6 passed (6), Tests 71 passed (71)`                                                                                                                                                                                                                                                                                                                                                                       |
| `cd apps/api/shared && bun x vitest run src/core/modules/notifications/dispatcher`                                                                                                                                  | `Test Files 1 passed (1), Tests 38 passed (38)`                                                                                                                                                                                                                                                                                                                                                                       |
| `cd apps/api/tier/bff && bun x vitest run src/modules/runbooks src/modules/secret-rotation src/modules/alerts`                                                                                                      | `Test Files 10 passed (10), Tests 63 passed (63)`                                                                                                                                                                                                                                                                                                                                                                     |
| `cd apps/dashboard && bun x vitest run src/domains/runbooks src/domains/secret-rotation`                                                                                                                            | `Test Files 2 passed (2), Tests 34 passed (34)`                                                                                                                                                                                                                                                                                                                                                                       |
| `cd packages/contracts/bff && bun check --no-script modules/runbooks/runbooks.ts modules/secret-rotation/secret-rotation.ts`                                                                                        | `✓ No type errors in 2 files`                                                                                                                                                                                                                                                                                                                                                                                         |
| `cd apps/api/tier/bff && bun check --no-script --no-follow-imports $(find src/modules/runbooks src/modules/secret-rotation -name '*.ts' ! -name '*.spec.ts')`                                                       | 23 errors in 2 files (`runbooks.service.ts`, `secret-rotation.service.ts`): `effectFor` / `Effect<any, unknown, unknown>` cascade from unbuilt `@deployer/service-client` workspace dist, same class as existing `schedules.service.ts`; no errors in controllers/modules/ports/errors/specs. (`--no-follow-imports` on runtime controller reports only TS2305 stale runtime contract dist; shared dispatcher clean.) |
| `cd apps/dashboard && bun check --no-script --no-follow-imports --all $(find src/domains/runbooks src/domains/secret-rotation 'src/app/(app)/runbooks' 'src/app/(app)/security' -name '*.ts' -o -name '*.tsx' ...)` | 239 errors in 10 files, all cascading from missing `orpc.runbooks`/`orpc.secretRotation` until primary applies the BFF contract barrel snippet; pure model specs pass.                                                                                                                                                                                                                                                |
| `bun --bun scripts/check-access-requirements.ts`                                                                                                                                                                    | `OK: every served procedure declares exactly one access middleware (47 legacy procedure(s) in 4 controller(s) excepted).` (new controllers declared)                                                                                                                                                                                                                                                                  |
| `bun --bun scripts/check-contract-errors.ts`                                                                                                                                                                        | `OK: all 1837 contract procedures declare .errors()`                                                                                                                                                                                                                                                                                                                                                                  |
| `bun --bun scripts/check-contract-implementations.ts`                                                                                                                                                               | Fails only on unrelated pre-existing/unowned `apps/api/tier/node-agent/src/modules/runtime/controllers/workload-credentials.controller.ts:29 procedure(workloadCredentialSyncContract) — no contract package declares workloadCredentialSyncContract`; no runbook/secret-rotation duplicate contract names remain.                                                                                                    |
| `bun --bun scripts/check-package-subpath-imports.ts`                                                                                                                                                                | `ok — every subpath is exported by its package`                                                                                                                                                                                                                                                                                                                                                                       |
| `bun --bun scripts/check-dashboard-polling.ts`                                                                                                                                                                      | `PASS: no new dashboard polling — 3 legacy refetchInterval site(s)`                                                                                                                                                                                                                                                                                                                                                   |
| `bun --bun scripts/check-design-tokens.ts`                                                                                                                                                                          | `PASS: no new design-token findings — 20 recorded site(s)`                                                                                                                                                                                                                                                                                                                                                            |
| `bun --bun scripts/check-a11y-audit.ts`                                                                                                                                                                             | `PASS: no new accessibility-audit findings — 6 recorded site(s)`                                                                                                                                                                                                                                                                                                                                                      |
| `bun x prettier --check <67 touched/new files>`                                                                                                                                                                     | `All matched files use Prettier code style!`                                                                                                                                                                                                                                                                                                                                                                          |
| Worker C literal scan on new `.tsx` files; Worker B `scanLiterals` on owned `.tsx`                                                                                                                                  | `[]` findings; no en/de or allowlist edits needed.                                                                                                                                                                                                                                                                                                                                                                    |
| Worker A: `cd packages/contracts/runtime && bun check --no-script modules/automation.ts`                                                                                                                            | `✓ No type errors in 1 file`                                                                                                                                                                                                                                                                                                                                                                                          |
| Worker A: runtime/shared/BFF targeted specs (before manager rerun)                                                                                                                                                  | 6 files/71 tests, 1 file/38 tests, 5 files/36 tests (then manager combined BFF 10/63 after B/C additions)                                                                                                                                                                                                                                                                                                             |
| Worker B: `cd packages/contracts/bff && bun check --no-script modules/secret-rotation/secret-rotation.ts` (+spec)                                                                                                   | `✓ No type errors in 1/2 files`                                                                                                                                                                                                                                                                                                                                                                                       |
| Worker B: `cd apps/api/tier/bff && bun x vitest run src/modules/secret-rotation`                                                                                                                                    | 2 files / 16 tests passed; `cd apps/dashboard && bun x vitest run src/domains/secret-rotation` 1 file / 15 tests passed                                                                                                                                                                                                                                                                                               |
| Worker C: `cd packages/contracts/bff && bun check --no-script modules/runbooks/runbooks.ts`                                                                                                                         | `✓ No type errors in 1 file`; `cd apps/api/tier/bff && bun x vitest run src/modules/runbooks` 3 files / 11 tests passed; `cd apps/dashboard && bun x vitest run src/domains/runbooks` 1 file / 19 tests passed                                                                                                                                                                                                        |
| Worker B: `cd apps/dashboard && bun x vitest run src/domains/secret-rotation` (after rename)                                                                                                                        | 2 files / 16 tests (BFF); dashboard 1/15 passed before manager combined run                                                                                                                                                                                                                                                                                                                                           |

Formatting: all touched TypeScript/TSX files formatted with `bun x prettier --write`.

## Blockers / primary actions

1. Apply shared snippets §1–§4 (BFF contract barrel, `bff.module.ts`, zero-input-get
   entry, platform-audit mapper + `isExplicitlyRecorded`) and §5 (regenerate dashboard
   routes; optional nav + en/de keys). Without §1, dashboard `orpc.runbooks` /
   `orpc.secretRotation` type-check fails; without §4, explicit audit rows duplicate the
   interceptor fallback.
2. Rebuild workspace type dist (`packages/contracts/runtime`, `packages/contracts/bff`,
   `@deployer/service-client` etc.) in the primary's build step so `bun check` resolves
   the new `runbookSystemDispatchContract` export and `effectFor` types cleanly.
3. Regenerate OpenAPI snapshot (`bun scripts/generate-openapi.ts`) after all bundles merge.
4. Reconcile unrelated `check-contract-implementations` failure from
   `workload-credentials.controller.ts` (`workloadCredentialSyncContract`) owned by F01 /
   primary; F06 contract names are unique (`bffRunbook*Contract`,
   `bffSecretRotation*Contract`, runtime `runbookSystemDispatchContract`).
5. Optional: wire shared `NotificationsModule` outbox consumer (identity) to a signed
   runbook trigger client if outbox-origin incidents must trigger runbooks; F06 wires the
   BFF alert evaluator dispatcher path.

## Commit plan

None. No commits or pushes were made by any worker or manager; primary integrates and
commits. Suggested grouping if useful: (a) runtime system-dispatch contract/service/
repository/controller + tests; (b) shared notification dispatcher hook + BFF alerts
signed client + module wiring + tests; (c) BFF runbook contract/module/controller/
service/audit + tests; (d) BFF secret-rotation contract/module/controller/service/
step-up/audit + tests; (e) dashboard runbooks + secret-rotation domains/routes + model
tests; (f) shared barrel/module/audit-mapper/route-registry snippets + OpenAPI snapshot
regeneration.
