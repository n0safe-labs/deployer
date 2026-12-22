# I04 — Enterprise trust, governance & approvals: integration handoff

Bundle **I04** of the I-wave (`docs/feature-wave/I00-roadmap.md`), base `7e403e6b8`
(includes H-wave). Worktree `/Users/mathis/.local/share/opencode/worktree/iwave`,
branch `iwave`. No manager or worker committed or pushed. Shared barrels,
`table-ownership.ts`, app module registrations and BFF files are **not** edited
by this bundle; exact snippets for primary follow.

## Slots, tables and migrations

I04 owns slots **0383–0387** (`20261216022400`–`20261216022800`, +1 min per slot).

| Slot      | Migration                                                                                   | Change                                                                                                                                                                                                                                                                                                                |
| --------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0383      | `packages/schema/migrations/global/20261216022400_0383_access_elevations/migration.sql`     | New `access_elevations` table (`pending/active/revoked/expired/denied`, org + requester + action binding + approval/grant/step-up refs, TTL bounds 60..3600 and break-glass <= 1800, org/status + requester indexes). Drizzle: `packages/schema/src/global/identity/elevation.ts`.                                    |
| 0384      | `packages/schema/migrations/global/20261216022500_0384_audit_org_attribution/migration.sql` | Adds nullable `organization_id` to `auth_audit_events` and `platform_audit_events` with `(organization_id, id)` and `(organization_id, created_at/occurred_at)` indexes. Drizzle: `packages/schema/src/global/identity/audit.ts`, `packages/schema/src/global/platform/platform-audit.ts`.                            |
| 0385–0387 | unused / reserved                                                                           | No additional schema change: guardrail policies/decisions use existing `authz_policies`/`authz_decisions`; MCP/elevation approval policies are code entries; node exec sessions use node-agent's append-only local SQLite migrations (`apps/api/tier/node-agent/src/local/exec-session-store/exec-session-store.ts`). |

Migration specs: `packages/schema/src/global/identity/access-elevation-migration.spec.ts`,
`packages/schema/src/global/identity/audit-org-attribution-migration.spec.ts`.

### Shared schema wiring (primary)

```ts
// packages/schema/src/global/identity/index.ts
export * from './elevation'

// packages/schema/src/service/identity/index.ts
export { accessElevations } from '../../global/identity/elevation'

// packages/schema/src/ownership/table-ownership.ts — TABLE_OWNERSHIP
access_elevations: 'identity',
```

`audit.ts` and `platform-audit.ts` are existing files already exported; no new
barrel entry is needed for 0384.

## Feature summaries

### 1. Guardrail policy platform

- Pure additions in `packages/auth/src/permissions/guardrail/`:
  `policy-validation.ts` (stored/draft validation, typed issues, effect/mode/
  requirement/limit/match checks) and `policy-bundle.ts` (deterministic canonical
  bundle, digest, HMAC-SHA256 signature with purpose `deployer:authz-policy-bundle:v1`,
  timing-safe verify, explain). Exported from `packages/auth/src/permissions/index.ts`.
- Identity module `apps/api/tier/identity/src/modules/guardrail/`:
  `guardrail.errors.ts`, `guardrail.repository.ts` (Drizzle CRUD over
  `authz_policies`; bounded `authz_decisions` append/prune newest 5000/read),
  `guardrail.rules.ts` (stored row -> `GuardrailPolicy`; combine grant decision
    - approval policy requirement + guardrail verdict), `guardrail.service.ts`
      (`GuardrailPolicyService`, `static live`: list/get/create/update/delete,
      evaluate/explain, signedPolicyBundle/verifyPolicyBundle, decisionLog;
      `off` excluded, `shadow` reported not enforced, `enforce` deny blocks;
      decision log records hashed actor, mode, enforced, wouldStatus, reason),
      `controllers/guardrail.controller.ts`, `guardrail.module.ts`.
- Request-path integration: `apps/api/tier/identity/src/modules/approval/approval.service.ts`
  optionally yields `GuardrailPolicyService` via `Effect.serviceOption` in
  `guard`/`guardAction`; enforced deny refuses with `ApprovalForbidden`, shadow
  never changes the decision, existing approval specs without the service keep
  their behavior.
- Contracts: `packages/contracts/identity/modules/guardrail/index.ts`
  (`guardrailContract`: listPolicies, signedPolicyBundle, verifyPolicyBundle,
  getPolicy, createPolicy, updatePolicy, deletePolicy, evaluate, explain,
  decisionLog). Endpoints `/authz/policies*`, `/authz/guardrails/*`,
  `/authz/decisions`.
- Tests: `policy-validation.spec.ts`, `policy-bundle.spec.ts`,
  `packages/contracts/identity/modules/guardrail/index.spec.ts`,
  `guardrail.{rules,service,repository}.spec.ts`,
  `guardrail.approval-integration.spec.ts`,
  `controllers/guardrail.controller.spec.ts`.

### 2. JIT access elevation / break-glass

- Schema/migration 0383; token helper `packages/auth/src/authz/elevation-grant.ts`
  exported from `packages/auth/src/authz/index.ts` (`signElevationGrant`,
  `verifyElevationGrant`, purpose `deployer:exec-elevation:v1`).
- Identity module `apps/api/tier/identity/src/modules/elevation/`:
  `elevation.errors.ts`, `elevation.rules.ts` (reason/ttl/scope/permission/role
  validation, deterministic resource/action hash, org only from trusted
  `currentOrganizationId()`), `elevation.repository.ts` (Drizzle over
  `access_elevations` + `authz_grants`; activate transaction inserts grant with
  `source='elevation'`, `effect='allow'`, expiring at `min(request expiresAt,
now+ttl)`, revoke sets `revoked_at`), `elevation.service.ts`
  (`request`: pending elevation + exact action-bound approval request via
  `ApprovalService.requestAction` with `access.elevation.grant` /
  `access.break_glass`; `activate`: owner only, fresh passkey step-up
  `StepUpService.assertCritical()`, exact `ApprovalService.requireAction`
  consume, grant insert + signed node token + audit; `revoke`; `list`/`get`
  org/requester scoped; stale expiry audited), `controllers/elevation.controller.ts`,
  `elevation.module.ts`.
- Resolver enforcement: `elevation-resolver.spec.ts` proves `source='elevation'`
  grants are live before `expires_at` and gone after expiry/revocation through
  `permissionSnapshotReader`.
- Contracts: `packages/contracts/identity/modules/elevation/index.ts`
  (`elevationContract`: request/list/get/activate/revoke; `/authz/elevations*`).
- Audit actions added to `platform-audit-events.ts`: `access-elevation-requested`,
  `access-elevation-activated`, `access-elevation-revoked`, `access-elevation-expired`
  (with organizationId). Approval inbox surfaces pending elevation requests to approvers.
- Tests: `elevation.{rules,repository,service}.spec.ts`,
  `elevation-resolver.spec.ts`, `controllers/elevation.controller.spec.ts`,
  `elevation-grant.spec.ts`.

### 3. Action-bound approvals for MCP writes

- Identity policy entries in `apps/api/tier/identity/src/modules/approval/approval.policy.ts`:
  `access.elevation.grant` (`role:assign`), `access.break_glass`
  (`deployment:break-glass`), and all nine MCP write actions
  (`mcp.deployments.{trigger,rollback,scale,cancel,retry,promote}`,
  `mcp.releaseSets.{create,rollback}`, `mcp.runtime.call`), all
  `allowCapableBypass:false` (no model self-approval, no capable bypass).
  Existing `user.delete` entry retained.
- MCP: `apps/mcp/src/lib/approval-binding.ts` (exact identity hash formula
  `sha256(['approval.action', actionType, actionId, resourceHash].join('\0'))`,
  actionType `mcp.<tool>`, primary target id, canonical action resource hash),
  `apps/mcp/src/lib/approval-flow.ts` (BFF paths `/approvals/action`,
  `/approvals/require-action`), `plans.ts` (stores binding/requestId, peek/take,
  runtime.call), `tools/writes.ts` and `tools/runtime.ts`:
    - plan call: reads target facts, creates in-memory plan, POSTs
      `/approvals/action`, returns `mode:'plan'` + `planHash` + approval binding/
      requestId/status `pending` + next instruction to have a human approve in
      the dashboard/inbox; no write.
    - execute call (`approve:true` + same `planHash` + same args): recomputes
      binding, peeks plan, POSTs `/approvals/require-action` with exact triple;
      only 2xx (identity consumed approved, unexpired, exact action hash) consumes
      the plan and performs the BFF write once. Refusal returns typed
      `ToolExecutionError`, leaves plan retryable, performs no write. There are
      no MCP approve/decide tools. `runtime.call` GET stays read-only; POST/DELETE
      is two-phase + approval gated (`mcp.runtime.call`).
- Tests: `approval-binding.spec.ts` (identity cross-check vector),
  `tools/writes.spec.ts`, `tools/runtime.spec.ts`, `server/server.spec.ts`,
  `approval.policy.spec.ts`.
- Identity-side `user.delete` action-bound wiring is a small out-of-scope
  snippet below (policy entry already present); runtime-app process approval
  policy entries are owned by I01 — snippet below, no runtime-app process
  service files edited.

### 4. Org-scoped audit/SIEM attribution

- Schema/migration 0384 adds nullable `organization_id` to both audit trails.
- Identity audit module: `audit.repository.ts` carries `organizationId` on
  rows/queries/append, `orgFeed` ascending `id > afterId` query with
  organization equality (never matches NULL/other org), `membershipOf` on
  `organization_member`; `audit.service.ts` stamps
  `explicit ?? detail.organizationId (non-empty string) ?? validated trusted
x-organization-id header ?? null`, CSV includes org, `orgFeed` requires a
  user actor + membership and re-checks row org (defense in depth);
  `controllers/audit.controller.ts` adds `orgFeed` with `requireAuth()` +
  `accessDeferred`; `platform-audit-events.ts` extracts org attribution and
  adds elevation actions.
- Contracts: `packages/contracts/identity/modules/audit/index.ts` adds
  `organizationId` to row schema and `auditOrgFeedContract`
  (`GET /audit/org-feed`, query `organizationId?`, `afterId?` backfill cursor,
  `limit`, `actionPrefix`, `outcome`, `from`, `to`). `orgFeed` added to
  `auditContract` (auto-exported via existing audit module export).
- Negative tests: `audit.service.spec.ts` proves unattributed rows and other-org
  rows are excluded, non-member/other-org query refused, cursor/prefix/outcome/
  date filters preserved, stamping precedence + null when unattributed;
  `audit.repository.spec.ts` preserves org filter on cursor pages;
  `platform-audit-events.spec.ts` covers org stamping + elevation actions.
- Degraded: denial audit rows (`DenialAuditInstaller`) remain
  `organization_id = null` until the denial producer carries request/org
  attribution (`core/orpc/denial.ts` out of scope).

### 5. Node-side exec session recording/replay/redaction/kill switch

- Node-agent new local SQLite store
  `apps/api/tier/node-agent/src/local/exec-session-store/exec-session-store.ts`
  (`exec-sessions.db`, owner-only `0700/0600`, WAL/busy-timeout, append-only
  `PRAGMA user_version` migrations): `exec_sessions`, `exec_session_events`
  (per-session SHA-256 hash chain with seq/prev/payload hash), `exec_session_controls`
  (persisted kill switch). `openExecSessionStore(dataDir)`.
- Pure rules `modules/exec-sessions/rules/exec-session.ts`: event hash chain,
  redaction (bearer/token/password/secret/api_key/private key/URL creds,
  16k cap with truncation marker), command digest/redaction, local
  `verifyElevationGrant` matching identity token format exactly (derived key
  `deployer:exec-elevation:v1`, payload key order, epoch-ms timestamps,
  permission `container:exec`, optional node binding, expiry/tamper checks),
  typed errors.
- Service `modules/exec-sessions/services/exec-session.service.ts`
  (`ExecSessionService`, `static live`): start requires valid signed JIT grant
  with `container:exec`, refuses when kill switch engaged or token expired,
  stores grant/elevation/actor/org metadata + redacted command, audits via
  optional `RuntimeGovernanceStore`; record redacts payloads before persist,
  expires/kills stale sessions; replay verifies chain first and returns typed
  tamper error; kill appends kill event + state; engage kill switch kills all
  active sessions + blocks new starts; disengage/status; list/get.
- Controller `modules/exec-sessions/controllers/exec-session.controller.ts`
  (`MeshController`, group `execSessions`, admin/node door only, absent from
  `SERVICE_DOOR_PROCEDURES`): contracts `packages/contracts/node-agent/node/exec-sessions.ts`
  (`execSessionsContract`: start/list/get/record/replay/verify/kill +
  kill-switch status/engage/disengage; paths `/exec-sessions*`).
- Tests: `exec-session-store.spec.ts` (chain/tamper/redaction/reopen perms/
  kill switch/expiry/concurrency), `rules/exec-session.spec.ts` (token vector/
  tamper/expiry/permission/node, redaction), `services/exec-session.service.spec.ts`,
  `controllers/exec-session.controller.spec.ts`.

## Shared integration snippets (primary applies; not in tree)

### Identity contracts barrel/router

```ts
// packages/contracts/identity/index.ts
export * from './modules/guardrail'
export * from './modules/elevation'

import { guardrailContract } from './modules/guardrail'
import { elevationContract } from './modules/elevation'

export const identityContract = oc.router({
    // ...existing
    guardrail: guardrailContract,
    elevation: elevationContract,
})
```

`auditContract` already exports `orgFeed` through the existing audit module export.

### Identity app module + approval module

```ts
// apps/api/tier/identity/src/app.module.ts
import { GuardrailDomainModule } from './modules/guardrail/guardrail.module'
import { ElevationDomainModule } from './modules/elevation/elevation.module'

// imports: [ ..., GuardrailDomainModule, ElevationDomainModule ]
```

```ts
// apps/api/tier/identity/src/modules/approval/approval.module.ts
import { GuardrailDomainModule } from '@identity/modules/guardrail/guardrail.module'

// ApprovalDomainModule metadata
imports: [StepUpDomainModule, AuditDomainModule, GuardrailDomainModule],
```

`ElevationDomainModule` imports `ApprovalDomainModule`, `StepUpDomainModule`,
`AuditDomainModule` itself; `ApprovalDomainModule` needs `GuardrailDomainModule`
in its imports so `ApprovalService` can see `GuardrailPolicyService` through
`Effect.serviceOption` (absent import keeps existing behavior unchanged).

### Node-agent contracts + runtime transport module

```ts
// packages/contracts/node-agent/node/index.ts
export * from './exec-sessions'
```

No `meshNodeContract` router key: admin-only groups (`runtimeAudit`,
`workload`) are barrel-exported only; `execSessionsContract` is its own router
group and controller `static procedures` uses group `execSessions`. No
`SERVICE_DOOR_PROCEDURES` change.

```ts
// apps/api/tier/node-agent/src/transport/runtime-transport.module.ts
import {
    ExecSessionStore,
    openExecSessionStore,
} from '../local/exec-session-store/exec-session-store'
import { ExecSessionController } from '../modules/exec-sessions/controllers/exec-session.controller'
import { ExecSessionService } from '../modules/exec-sessions/services/exec-session.service'

// controllers: [ ..., ExecSessionController ]
// providers: [ ...,
{
    provide: ExecSessionStore,
    inject: [ConfigService],
    useFactory: (
        config: ConfigService<NodeAgentEnv, true>
    ): Promise<ExecSessionStore['Service']> =>
        openExecSessionStore(
            resolveDataDir({
                NODE_AGENT_DATA_DIR: config.get('NODE_AGENT_DATA_DIR', {
                    infer: true,
                }),
            })
        ),
},
{
    provide: ExecSessionService,
    useFactory: (): ExecSessionService['Service'] =>
        new ExecSessionService.live(),
},
// ]
```

### BFF: MCP action-bound approval routes

MCP calls `POST ${DEPLOYER_API_URL}/approvals/action` and
`POST ${DEPLOYER_API_URL}/approvals/require-action` (tests assert those exact
pathnames). Add contracts in `packages/contracts/bff/modules/attention/inbox.ts`,
controller methods in `InboxController` (`requireAuth` + `accessSelf`;
requesterId from session only), and service delegation to identity:

```ts
// contracts: POST /approvals/action body { actionType, actionId, resourceHash, scope?, reason, ttlSec?, requiredApprovals? }
//            POST /approvals/require-action body { actionType, actionId, resourceHash, actionHash? }
// identity approvalContract.requestAction -> returns accessRequest-shaped row
// identity approvalContract.requireAction -> returns { allowed: true }
// BFF must call identity requireAction via system actor claim with
// requesterId = authenticated caller id (never input body), and surface identity
// refusals non-2xx with approval_policy_missing/approval_required/approval_expired/
// approval_already_consumed messages; MCP maps codes safely and never echoes tokens.
```

### BFF: org audit attribution + SIEM filter/backfill

```ts
// platform-audit.service.ts — PlatformAuditEventInput
readonly organizationId?: string | null

// platform-audit.interceptor.ts — record(): trusted active org, no default
const rawOrg = headerOf(headers, 'x-organization-id')
const organizationId = rawOrg !== null && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(rawOrg.trim())
  ? rawOrg.trim()
  : null
await this.audit.recordQuietly({
  ...draft, ...actor, ...correlation, organizationId,
  metadata: requestAuditMetadata(facts.method, facts.path, facts.status),
})

// platform-audit.service.ts append(): pass organizationId: input.organizationId ?? null
// platform-audit.repository.ts — org membership visibility for non-platform-admin:
if (actor.organizationIds !== undefined) {
  conditions.push(
    actor.organizationIds.length === 0
      ? sql`false`
      : inArray(platformAuditEvents.organizationId, [...actor.organizationIds])
  )
}
// Keep organization_id out of hashed canonical fields so existing chains stay valid.
// NULL rows never match an org filter.
```

```ts
// audit-stream.event-source.ts — readBatch(): attributed equality, excludes NULL/other org
if (input.sink.organizationId !== null) {
    conditions.push(
        eq(platformAuditEvents.organizationId, input.sink.organizationId)
    )
}
// auth branch
if (input.sink.organizationId !== null) {
    conditions.push(
        eq(authAuditEvents.organizationId, input.sink.organizationId)
    )
}
// latestEventId(): same eq(organizationId, input.organizationId) predicate; remove
// project/service/org-resource OR-join and detail->>'organizationId' heuristic.

// Backfill: reset cursor to 0 for sink/source, then drain ascending with attributed filter:
await db
    .update(auditSiemCheckpoints)
    .set({
        lastDeliveredId: 0,
        lastDeliveredAt: null,
        consecutiveFailures: 0,
        leaseOwner: null,
        leaseExpiresAt: null,
        nextAttemptAt: now,
    })
    .where(
        and(
            eq(auditSiemCheckpoints.sinkId, sinkId),
            eq(auditSiemCheckpoints.source, source)
        )
    )
let afterId = 0
for (;;) {
    const batch = await readBatch({ sink, source, afterId, limit: 500 })
    if (batch.length === 0) break
    // deliver batch; then advance cursor
    afterId = batch[batch.length - 1]!.id
    await db
        .update(auditSiemCheckpoints)
        .set({ lastDeliveredId: afterId, lastDeliveredAt: now })
        .where(
            and(
                eq(auditSiemCheckpoints.sinkId, sinkId),
                eq(auditSiemCheckpoints.source, source)
            )
        )
}
```

Identity already exposes the org-attributed ascending cursor feed
(`GET /audit/org-feed`) for auth audit SIEM filtering/backfill; BFF may use it
or the direct `organization_id` column.

### BFF: elevation delegation (dashboard/inbox)

```ts
// identity elevationContract: request/list/get/activate/revoke
const elevation = clients.effectFor('identity', elevationContract)
yield * elevation.request({ body: input.body })
yield * elevation.list({ query: input.query })
yield * elevation.get({ params: { id: input.params.id } })
yield * elevation.activate({ params: { id: input.params.id }, body: {} })
yield * elevation.revoke({ params: { id: input.params.id }, body: input.body })
```

### Out-of-scope identity call-site snippets (not applied)

`user.delete` action-bound wiring in `apps/api/tier/identity/src/modules/user/services/user.service.ts`
(policy entry already present; replace legacy `ApprovalService.require('user:delete', ...)`):

```ts
yield *
    approvals.requireAction({
        actionType: 'user.delete',
        actionId: id,
        resourceHash: actionHash('user.delete', id),
    })
```

Runtime-app process approval policy entries are owned by **I01** (do not edit
runtime-app process service files from I04). I01 can add identity entries to
`APPROVAL_ACTION_POLICIES` and wire `withActionApproval`/`requireAction`:

```ts
// apps/api/tier/identity/src/modules/approval/approval.policy.ts (I01-owned coordination)
'process.create': { actionType: 'process.create', permission: 'container:exec', requiredApprovals: 1, ttlSec: 3600, allowCapableBypass: false },
'process.exec':   { actionType: 'process.exec',   permission: 'container:exec', requiredApprovals: 1, ttlSec: 3600, allowCapableBypass: false },

// runtime-app process service (I01-owned):
yield* withActionApproval(
  { actionType: 'process.exec', actionId: processId, resourceHash: canonicalProcessResourceHash },
  mutation
)
```

## Typed refusals, degraded paths, external dependencies

- **Guardrail**: invalid policy -> `GuardrailInvalid` (typed issues);
  unknown id -> `GuardrailNotFound`; builtin delete/rewrite ->
  `GuardrailBuiltinProtected`; missing `AUTH_SECRET`/`BETTER_AUTH_SECRET` for
  bundle sign/verify -> `GuardrailBundleSigningUnavailable` naming env and
  manual path; snapshot/repository failure -> `GuardrailRepositoryFailure`;
  enforced deny blocks approval guard with `ApprovalForbidden` (shadow logs only).
- **Elevation**: invalid input -> `ElevationInvalid`; non-member/cross-org or
  wrong requester -> `ElevationNotFound`/`ElevationForbidden` (never disclose
  other org); expired/settled -> `ElevationExpired`/`ElevationAlreadyConsumed`/
  `ElevationAlreadyActive`; missing fresh passkey -> `ElevationStepUpRequired`;
  missing signing secret -> `ElevationSigningUnavailable` (no token); approval
  refusal propagates typed approval errors (`approval_policy_missing`,
  `approval_required`, `approval_expired`, `approval_already_consumed`).
- **MCP**: plan/execute approval route failure or pending approval ->
  `ToolExecutionError` with safe message, no write; `approval_policy_missing` /
  `approval_required` / `approval_expired` / `approval_already_consumed` mapped
  without echoing raw body/token; plan remains retryable after refusal;
  `approve:true` alone never writes. Requires BFF routes above; until wired,
  plan/execute refuse with typed error (never fake success).
- **Audit/SIEM**: non-member/other-org query -> `Forbidden`; unattributed
  (`organization_id IS NULL`) and other-org rows excluded from org feed by SQL
  equality + service defense-in-depth; missing trusted org header -> no
  attribution (never defaults to a tenant); denial-audit rows stay unattributed
  until producer carries org; BFF platform audit/SIEM snippets required for
  platform trail stamping and SIEM org filter/backfill.
- **Node exec sessions**: kill switch engaged -> typed kill-switch refusal;
  invalid/expired/forged/wrong-secret/wrong-permission/wrong-node JIT token ->
  typed elevation refusal; session not found/expired/closed/tampered ->
  typed session errors (tamper never returns a chain as valid); missing store
  directory/DB failure -> typed store error; audit append best-effort via
  optional `RuntimeGovernanceStore`; admin door refuses peer/service doors;
  requires node-agent wiring snippet above.

## Validation actually run (sequential, targeted only)

- `cd packages/auth && bun --bun vitest run src/authz/elevation-grant.spec.ts src/permissions/guardrail/policy-validation.spec.ts src/permissions/guardrail/policy-bundle.spec.ts src/permissions/guardrail/guardrail.spec.ts` → 4 files / **45 passed**.
- `cd packages/schema && bun --bun vitest run src/global/identity/access-elevation-migration.spec.ts src/global/identity/audit-org-attribution-migration.spec.ts` → 2 files / **6 passed**.
- `cd packages/contracts/identity && bun --bun vitest run modules/audit/index.spec.ts modules/guardrail/index.spec.ts` → 2 files / **10 passed**.
- `cd apps/api/tier/identity && bun --bun vitest run src/modules/guardrail src/modules/elevation src/modules/approval/approval.policy.spec.ts src/modules/approval/approval.service.spec.ts src/modules/approval/approval-action.service.spec.ts src/modules/audit/audit.repository.spec.ts src/modules/audit/audit.service.spec.ts src/modules/audit/platform-audit-events/platform-audit-events.spec.ts` → 16 files / **152 passed**.
- `cd apps/mcp && bun --bun vitest run src/lib/approval-binding.spec.ts src/tools/writes.spec.ts src/tools/runtime.spec.ts src/server/server.spec.ts` → 4 files / **53 passed**.
- `cd apps/api/tier/node-agent && bun --bun vitest run src/modules/exec-sessions src/local/exec-session-store/exec-session-store.spec.ts` → 4 files / **32 passed**.
- `bun fmt` run on all touched TS/JSON files by each worker (no root-wide format). No `tsc`/`bun x tsc`, root build, install, turbo or whole-workspace gates run.

## Blockers / primary follow-ups

1. Apply shared snippets above: schema barrel/ownership, identity contracts
   barrel/router, identity app module + approval module imports, node-agent
   contract barrel + runtime-transport module, BFF approval routes, BFF platform
   audit org stamping/filtering and SIEM org filter/backfill, optional BFF
   elevation delegation.
2. Regenerate BFF OpenAPI snapshot/SDK/docs/literal allowlist/protocol artifacts
   after contracts barrel changes.
3. I01 coordination: add `process.create`/`process.exec` identity approval
   action policy entries + runtime-app process service `withActionApproval`
   wiring (snippet above; runtime-app process files untouched by I04).
4. Optional out-of-scope call-site hardening: `user.delete` action-bound guard
   snippet above; denial-audit producer org attribution; dashboard UI for
   guardrail policies/elevation/org feed/SIEM backfill if desired.
