# B09 — operations automation: integration notes

Branch `rewrite-v3`. This file lists every change that could **not** be made inside the
B09-owned paths because the file is shared with the other workstreams, plus the wiring
that connects the three features. Nothing here was applied to the shared files: the
snippets below are the exact edits the integrator must make, in the order given.

- Migration slots owned by B09: **0143, 0144, 0145 ONLY**.
    - `20261210170000_0143_runbooks`
    - `20261210171000_0144_secret_rotation_leases`
    - `20261210172000_0145_incident_postmortems_reports`
      They sort strictly after the committed 0139 slot and after B05/B08's 0140–0142 range;
      the ordering is checked by
      `packages/nest/schema/src/__tests__/global-migrations.spec.ts`.
- No B09 edit was made to: `apps/api/tier/*/src/app.module.ts`,
  `apps/api/tier/bff/src/bff.module.ts`, `packages/nest/schema/src/index.ts`,
  `packages/nest/schema/src/global/*/index.ts`, `packages/nest/schema/src/ownership/table-ownership.ts`,
  the package contract barrels (`packages/contracts/runtime/index.ts`,
  `packages/contracts/bff/index.ts`), root `package.json` / `bun.lock` / `turbo.json`,
  `infra/**`, dashboard nav/shell files.
- No dependency was added. B09's runtime rotation adapters declare their two peer
  procedures locally (`rotation-peer.contracts.ts`) instead of adding
  `@deployer/project-contracts` / `@deployer/identity-contracts` to the runtime
  workspace; see §5.4.

---

## 1. New tables and ownership

| Table                         | Owner     | Migration | Written by                                        |
| ----------------------------- | --------- | --------- | ------------------------------------------------- |
| `runbooks`                    | `runtime` | `0143`    | runtime automation management procedures          |
| `runbook_actions`             | `runtime` | `0143`    | runtime automation management procedures          |
| `runbook_runs`                | `runtime` | `0143`    | runbook trigger/executor                          |
| `runbook_action_runs`         | `runtime` | `0143`    | runbook executor                                  |
| `runbook_approvals`           | `runtime` | `0143`    | trigger/approval decision/clock reaper            |
| `runbook_events`              | `runtime` | `0143`    | every runbook writer (append-only audit)          |
| `secret_rotation_policies`    | `runtime` | `0144`    | runtime rotation service                          |
| `secret_leases`               | `runtime` | `0144`    | runtime rotation engine                           |
| `secret_rotation_runs`        | `runtime` | `0144`    | runtime rotation engine                           |
| `secret_rotation_state`       | `runtime` | `0144`    | runtime rotation scheduler (single row `default`) |
| `incident_postmortems`        | `bff`     | `0145`    | BFF inbox postmortem service                      |
| `incident_postmortem_actions` | `bff`     | `0145`    | BFF inbox postmortem service                      |
| `operational_reports`         | `bff`     | `0145`    | BFF usage service (SLO/incident reports)          |

`incident_postmortems.incident_id` is the public incident id
(`<resourceKey>@<openedAt ms>` from `incidentIdOf`), not a foreign key: an incident is
a generation folded from one `notification_incidents` row per channel. The unique
index on `incident_id` is the one-document rule.

### 1.1 `packages/nest/schema/src/ownership/table-ownership.ts`

Add to the **runtime** section (after `service_schedule_runs` is a natural anchor):

```ts
    // B09: executable runbooks. The runtime is the process that executes the
    // actions, so it owns the book, its ordered actions, the runs, the per-action
    // outcomes, the approval gate and the append-only audit trail.
    runbooks: 'runtime',
    runbook_actions: 'runtime',
    runbook_runs: 'runtime',
    runbook_action_runs: 'runtime',
    runbook_approvals: 'runtime',
    runbook_events: 'runtime',
    // B09: scheduled secret rotation — policies, the credential leases they
    // issue, the run ledger, and the single scheduler-state row. The runtime is
    // the only writer; the system calls to project/identity are contract calls.
    secret_rotation_policies: 'runtime',
    secret_leases: 'runtime',
    secret_rotation_runs: 'runtime',
    secret_rotation_state: 'runtime',
```

Add to the **bff** section, directly after `access_review_event: 'bff',`:

```ts
    // B09: incident postmortems (the RCA document + its follow-ups) and the
    // generated SLO/incident reports. The BFF is the editor and renderer; the
    // incident ledger and the SLO evidence stay with their owners.
    incident_postmortems: 'bff',
    incident_postmortem_actions: 'bff',
    operational_reports: 'bff',
```

**Apply each ownership block in the same change as its barrel line.** The ownership
spec reads the schema through `src/global/index.ts`: a barrel line without claims
fails with unclaimed tables, and claims without the barrel fail with stale claims.
Until both land, the tables are imported by subpath and are intentionally not
claimed.

### 1.2 Schema barrels

`packages/nest/schema/src/global/runtime/index.ts`:

```ts
export * from './runbook'
export * from './secret-rotation'
```

`packages/nest/schema/src/global/platform/index.ts` (alphabetical, after
`./github-provider`, before `./metric-sample`):

```ts
export * from './incident-postmortem'
```

`packages/nest/schema/src/index.ts` needs no edit: it re-exports the global barrel.

---

## 2. Runtime contract barrel

The runtime controllers import their new contracts by subpath
(`@deployer/runtime-contracts/modules/automation`,
`@deployer/runtime-contracts/modules/secret-rotation`), so the service compiles and
serves before this edit. Apply it when a client (BFF/dashboard) should bind the
composed runtime router.

`packages/contracts/runtime/index.ts`:

```ts
export * from './modules/automation'
export * from './modules/secret-rotation'
```

```ts
import { runbookContract } from './modules/automation'
import { secretRotationContract } from './modules/secret-rotation'
```

Add to the `runtimeContract` type annotation and the `oc.router({ … })` object:

```ts
runbooks: typeof runbookContract
secretRotation: typeof secretRotationContract
```

```ts
    runbooks: runbookContract,
    secretRotation: secretRotationContract,
```

No BFF contract barrel edit is needed: the postmortem procedures were added to the
existing `inboxContract` and the report kinds to the existing `usageContract`, both
already composed as `inbox` / `usage`.

**Build-entry requirement.** The runtime controllers import the two new contract
modules by subpath, so `packages/contracts/runtime/pkg-build.config.ts` must list them
in `entries` (next to `modules/kubernetes-clusters.ts`):

```ts
        'modules/automation.ts',
        'modules/secret-rotation.ts',
```

Without these entries `pkg-build --types` does not emit
`dist/types/modules/automation.d.ts` / `secret-rotation.d.ts`, and the runtime
type-check fails on the subpath import. Alternatively, add the barrel exports above and
change the controllers to import from the package root; the entries are the smaller
change.

---

## 3. App module registration

Only the runtime root needs a new module. The BFF's `InboxModule` and `UsageModule`
are already registered in `apps/api/tier/bff/src/bff.module.ts`; their new providers
live inside them.

`apps/api/tier/runtime/src/app.module.ts`:

```ts
import { AutomationModule } from './modules/automation/automation.module'
```

```ts
        AutomationModule,
```

Place it beside `SchedulesModule` in the `imports` array. `AutomationModule` imports
`RunbooksModule` and `RotationModule`; it owns no controller or provider of its own.
Registering it starts both clocks (runbook schedule + secret rotation).

The project and identity controllers/services gained their system-only procedures
inside the existing modules, so no `app.module.ts` change is needed there.

---

## 4. Feature 1 — executable runbooks

### 4.1 What shipped

- `runbooks`: trigger kind (`manual`/`alert`/`incident`/`schedule`), trigger config,
  approval requirement + approver list, dry-run default, retry cap, timeout, row
  version; tenant `organization_id`; optional `project_id` / `service_id`.
- `runbook_actions`: ordered curated actions
  (`restart`/`redeploy`/`scale`/`rollback`/`run_command`/`webhook`) with per-action
  config, `continue_on_failure`, retries and timeout.
- `runbook_runs` / `runbook_action_runs`: the run row is written **before** the first
  side effect; each action row carries `attempts` and a typed `outcome`
  (`succeeded`/`failed`/`unsupported`/`dry_run`). Aggregate status is `succeeded`
  only when every action succeeded; `partial` when some succeeded and some failed;
  `failed` when nothing succeeded; `dry_run` when no side effect ran; `cancelled`.
- `runbook_approvals`: pending/approved/rejected/expired, with an expiry evaluated on
  read/decision and reaped by the clock. A run requiring approval never executes
  before it. An empty approver list persists `approval_unavailable` (`failed`) — no
  silent allow.
- `runbook_events`: append-only audit of create/update/trigger/approval/action/status.
- Schedule trigger: a leader-safe clock (named advisory lease
  `runtime/runbook-schedules`) fires one due slot; `summary.scheduledFor` refuses a
  double fire; no catch-up replay.
- Alert/incident trigger: `POST /runbooks/{id}/trigger` with a signed
  `requireSystemActor('runtime')` claim; trigger kind and dedupe key are checked.

### 4.2 Real action paths

| Action        | Path                                                                                                                                                 |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `restart`     | `DockerEngine.containers.listByDeployment(latest success)` + `containers.restart(id)` per running container                                          |
| `redeploy`    | `DeploymentService.triggerDeploymentAsSystem({ serviceId, environmentId/environment }, 'runbook/<id>')`                                              |
| `scale`       | the swarm path `DeploymentScaleService.scale` wraps: latest success → `resolveSwarmServiceName` → `DockerEngine.swarmServices.scale(name, replicas)` |
| `rollback`    | `DeploymentService.rollbackDeployment(from, target, null, reason, 'operator')`                                                                       |
| `run_command` | `DockerEngine.exec.capture(containerId, ['/bin/sh', '-lc', command])` with timeout                                                                   |
| `webhook`     | real `fetch`, redirects refused, timeout aborts, status code recorded                                                                                |

`scale` on a plain-container deployment (no swarm identity) is a typed
`unsupported` outcome, never success. Every other refusal is a persisted `failed`
outcome with the reason (no deployment, no running container, no environment, no
rollback target, non-2xx webhook, non-zero command, timeout, `approval_unavailable`).

### 4.3 Degraded paths

1. **No alert/incident dispatcher is wired.** The endpoint and stored trigger config
   are ready; the BFF alert evaluator / incident service must call it with a signed
   system actor. Nothing subscribes automatically in this change.
2. **No approvers.** A book may be saved with `approval_required` and an empty list;
   the read shows a warning and every trigger persists `approval_unavailable`
   (`failed`) instead of parking forever.
3. **Approval expiry while the process is down.** The reaper runs in the schedule
   clock; an expired approval stays `pending` until the next read/clock, but cannot be
   approved after its deadline (the decision checks the clock first).
4. **`run_command`** requires a running container; a timed-out exec is reported
   `timedOut`, but Docker exec cannot guarantee the in-container process was killed.
5. **`restart`** requires a running container; zero running containers is `failed`.
6. **`redeploy`** needs a resolvable environment; **`rollback`** needs a
   configured/previous target and a sealed manifest.
7. **`scale`** is swarm-only; plain-container deployments are `unsupported`.
8. **Webhook** timeout/refusal is `failed`; non-2xx is `failed` with the status code;
   redirects are not followed.
9. **Node-local engine**: restart/scale/exec address this replica's Docker engine; a
   container on another mesh node fails with the engine's reason.
10. **Schedule**: one advisory-lease leader, no catch-up replay (the first missed slot
    fires once), `summary.scheduledFor` prevents a double fire.
11. **Console surface**: there is no dashboard screen for the runbook catalogue, its
    actions or its runs in this change (the B09 dashboard ownership is the incident
    page only). The runtime contract exposes the full management surface; a BFF
    composition and a settings screen are a follow-up.

---

## 5. Feature 2 — scheduled secret rotation + leases

### 5.1 What shipped

- `secret_rotation_policies`: target kind
  (`environment_variable`/`managed_database_user`/`api_key`/`provider_credential`),
  interval, lease TTL, status (`active`/`paused`/`unsupported`), next due, last
  outcome, unsupported reason, optimistic `row_version`.
- `secret_leases`: issued on every successful rotation with
  `expires_at = now + lease_ttl_seconds` (or `interval_seconds` when the TTL is `0`);
  the previous live lease is superseded; expired leases are swept; a policy whose
  newest lease expired without a replacement is stale. API-key material is sealed in
  `credential_ciphertext` (the `encryptedText` codec) and revealed exactly once.
- `secret_rotation_runs`: `running → succeeded | failed | unsupported | skipped`,
  attempt, error, detail (backoff, adapter detail, notification result).
- `secret_rotation_state`: single row `default`; one conditional UPDATE grants a
  3-tick leader lease. `last_success_at` (never `last_tick_at`) is the only freshness
  proof. Stale/expired is `stale`, not healthy.
- Scheduler: ~30 s tick (`SECRET_ROTATION_TICK_MS`, min 5000), one policy per tick,
  bounded exponential backoff (1 min → 6 h), unsupported is terminal and clears
  `next_rotation_at`, no retry loop.
- Alerts: rotation-specific operator webhook (same HMAC scheme as
  `OperatorWebhookNotifier`) plus `health`/`state` through the contract; notification
  results are recorded in the run detail (`notified`).
- Adapters: project env-var rotation, identity API-key rotation, managed database
  password rotation through `docker exec`, provider credentials reported
  `unsupported`.

### 5.2 Adapter matrix

| Target kind             | Path                                                                                                               | Outcome                                                                                   |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| `environment_variable`  | `clientForWithHeaders('project', …)` → project `rotate-scheduled`                                                  | Real. Project generates/stores the value; the wire carries no secret.                     |
| `api_key`               | `clientForWithHeaders('identity', …)` → identity `rotate-scheduled`                                                | Real. The returned key is sealed into `secret_leases.credential_ciphertext`; reveal once. |
| `managed_database_user` | `docker.exec.run(container, …)` on the managed DB's swarm task; `ALTER ROLE` / `ALTER USER` / `changeUserPassword` | Real for `postgres`, `mysql`, `mariadb`, `mongodb`. Redis is `unsupported`.               |
| `provider_credential`   | none                                                                                                               | Typed `unsupported`: policy `status='unsupported'`, `next_rotation_at` cleared, no retry. |

### 5.3 Project + identity system procedures (already applied in the owning files)

- Project contract: `projectRotateEnvironmentVariableScheduledContract`, path
  `POST /projects/{id}/environments/{environmentId}/variables/{variableId}/rotate-scheduled`,
  body `{ retirePrevious?: boolean }`, output `{ variableId, rotatedAt, key }`.
  Controller: `requireSystemActor('project')`. Service: `rotateScheduled(...)` skips
  the user project-access assertion, keeps `requireEnvironment` + secret/immutability
  checks, generates a 32-byte base64url value server-side, calls `store.rotate` with
  `retirePrevious`, records scan findings, and never returns the value.
- Identity contract: `apiKeyRotateScheduledContract`, path
  `POST /api-keys/{id}/rotate-scheduled`, output `{ apiKey, key, rotated }` (key
  material exactly once). Controller: `requireSystemActor('identity')`. Service:
  `rotateScheduled(id)` bypasses step-up, keeps revoked/expired/legacy-role checks,
  re-validates the key's role, mints the replacement with the same scope/role, and
  audits as `actorId: 'system:secret-rotation'`.
- Identity repository: `findForRotation(id)` / `updateCredentialsForRotation(id, patch)`
  are the owner-less reads/writes the system call needs.

### 5.4 Peer client and dependency decision

The runtime does **not** depend on `@deployer/project-contracts` /
`@deployer/identity-contracts`. The adapters declare the two peer procedures locally
in `apps/api/tier/runtime/src/modules/automation/rotation/targets/rotation-peer.contracts.ts`
with byte-for-byte equal paths/bodies. They use the supported
`ServiceClient.clientForWithHeaders` with **both** the signed
`x-deployer-system-actor` claim and `x-organization-id` (the peer repositories are
tenant-scoped; `systemActorClientFor` carries only the claim, which would miss or
touch the wrong tenant).

If the integrator prefers the shared contracts, add the two workspace dependencies to
`apps/api/tier/runtime/package.json` (and `bun.lock`), delete
`rotation-peer.contracts.ts`, and import `projectContract` / `apiKeyContract`. This is
optional; the local declaration is intentional and tested.

### 5.5 Environment

| Variable                         | Default              | Meaning                                                         |
| -------------------------------- | -------------------- | --------------------------------------------------------------- |
| `SECRET_ROTATION_TICK_MS`        | `30000` (min `5000`) | Scheduler tick; lease TTL is 3 ticks.                           |
| `DEPLOYER_NOTIFY_WEBHOOK_URL`    | unset                | Reused operator relay; unset disables alerts.                   |
| `DEPLOYER_NOTIFY_WEBHOOK_SECRET` | unset                | HMAC key for `x-deployer-signature: sha256=<timestamp>.<body>`. |

### 5.6 Degraded paths

- **Provider credentials**: no rotation API is called. Terminal `unsupported` with a
  reason; never retried. An operator rotates at the provider and creates a new policy.
- **Redis managed databases**: no in-place user-password rotation; `unsupported` with
  the engine name, never a fake success.
- **Managed database redeploy**: `ALTER USER` changes the engine password immediately,
  but running services keep the old value in their environment until their next
  redeploy. `detail.redeployRequired` is `true`.
- **Managed database exec availability**: a database with no running swarm task is a
  `failed` run ("start it and retry"), not a success.
- **Managed database store failure after ALTER**: the adapter attempts to restore the
  old password; a failed restore is stated in the run error and the operator must
  reconcile manually.
- **API-key seal failure**: the run is `failed` and the error says the replacement must
  be revoked — the platform cannot recover material it failed to store. No plaintext
  fallback.
- **Webhook**: unreachable/disabled is recorded as `notified: false` in the run detail
  and never fails the rotation. Delivery is one attempt plus one 5xx retry.
- **Policy delete**: the service revokes every lease first, then deletes the policy;
  the FK cascade removes runs/leases. Pause instead to keep history.
- **Leader loss**: Postgres state, not an advisory lock. A hung leader blocks new work
  until its 3-tick lease expires; health reports `stale` at expiry. If every replica is
  down, nothing evaluates health and no webhook fires; an external rule should poll
  `secretRotation.health`.
- **First cycle**: `never_ran` until the first tick completes; not an incident.
- **Console surface**: there is no dashboard screen for rotation policies, leases or
  runs in this change (the B09 dashboard ownership is the incident page only). The
  runtime contract exposes policies/runs/leases/health; a BFF composition and a
  settings screen are a follow-up. Until then the feature is API/worker-only.
- **Managed-DB command visibility**: the generated password is passed in the
  in-container `sh -c` command (not in host argv, logs or API responses). A process
  observer inside the database container could see it for the duration of the exec;
  a stdin/env-based variant is a follow-up.
- **Reveal is admin + audit, not step-up**: the runtime has no step-up surface. A
  one-time reveal requires `superAdmin`/`admin` and writes an audit run row; a BFF
  screen should add step-up before calling it.

---

## 6. Feature 3 — incident postmortems + SLO/incident reports

### 6.1 What shipped

- `incident_postmortems`: one document per public incident id, status
  `draft → in_review → approved → published`, RCA fields (summary, root cause, impact,
  detection, contributing factors, lessons, pinned timeline), approver/time,
  publisher/time, optimistic `row_version`.
- `incident_postmortem_actions`: action items with owner (user id or label), priority,
  status, due date, completion time; editable until published.
- `operational_reports`: `slo`/`incident` kind, JSON/CSV, completed/failed, period,
  stored content, size, generator, error. Each generation is a new row with its own
  content — never a reused snapshot.
- Incident detail carries `postmortem: summary | null`; the incident page links to the
  document and shows "Create postmortem" when none exists.
- Usage reports: `usageReportKindSchema` gained `slo` and `incident`;
  `usageReportSchema` gained `kind: … | null` (`null` for identity reports, which store
  sections not a screen category). `usageScheduleCreateInputSchema.kind` stays the
  three identity-backed kinds.

### 6.2 Report data sources (fresh per generation)

- **SLO**: `UsageService.sloSummary(now)` calls
  `PlatformMetricsRepository.serviceProbeSlo(now)` +
  `projectDeploymentSlo(now)` and `toPlatformSloSummary({ services, projects, now })` —
  the same pair of queries/projection the platform SLO panel uses. Stores objectives,
  target, samples, good, observed ratio, p95, burn rates, error budget, state,
  `generatedAt`, period. A source failure stores `failed` + `error` + null content.
- **Incident**: `UsageService.readIncidents(period)` calls the shipped
  `IncidentService.list({ since: null, … })`, paged 100 at a time up to 500 incidents /
  20 pages, filtered to incidents overlapping the period
  (`openedAt <= periodEnd` and (`closedAt === null` or `closedAt >= periodStart`)).
  Stores id, resource key, title, severity, state, opened/closed, service, resource
  type/id, timeline summary, `notChecked`, `truncated`. A source failure stores
  `failed`.
- `reportFile` returns the stored `content`; it never re-renders. The specs prove two
  different evidence sets produce two different stored bodies.

### 6.3 BFF wiring (already applied inside owned modules)

`InboxModule` registers/exports `IncidentPostmortemRepository`,
`IncidentPostmortemService` and the new `IncidentPostmortemController` (same
`requireAuth` → `requirePlatformRole([...INCIDENT_ROLES])` → `accessDelegated` gate as
the incident controller).

`UsageModule` imports `PlatformMetricsModule` and `InboxModule`, provides
`OperationalReportRepository`, and adds `DatabasePort` to its module context. The
usage controller passes an `isOperator` flag: `slo`/`incident` generation and local
report delete/download are operator-only; the usage screen omits the local report list
for other sessions.

### 6.4 Required out-of-scope dashboard edit (NOT applied)

`apps/dashboard/src/domains/usage/labels.ts` has an exhaustive
`Record<UsageReportKind, string>`. Widening the enum breaks its type-check. Add:

```ts
export const KIND_LABEL: Record<UsageReportKind, string> = {
    usage: 'Resource usage',
    deployments: 'Deployments',
    audit: 'Access audit',
    slo: 'SLO report',
    incident: 'Incident report',
}
```

Optionally add the two entries to `REPORT_KINDS` if the settings screen should offer
them in its generate form; the incident page's own button does not need that.

**Second required out-of-scope edit.** Widening `UsageReportKind` also widens the
`kind` state in `apps/dashboard/src/app/(app)/settings/usage/page.tsx` (already modified
by B08), while `apps/dashboard/src/domains/usage/hooks.ts` deliberately keeps the three
identity-backed kinds for `useGenerateReport`/`useCreateSchedule`. The settings screen
does not offer `slo`/`incident`, so narrow its two sheet states:

```ts
// apps/dashboard/src/app/(app)/settings/usage/page.tsx
type IdentityReportKind = Exclude<UsageReportKind, 'slo' | 'incident'>

// in GenerateSheet and ScheduleSheet:
const [kind, setKind] = useState<IdentityReportKind>('usage')
// and the Select handler:
setKind(value as IdentityReportKind)
```

(Alternative, if the page cannot be touched: widen the two `kind` fields in
`apps/dashboard/src/domains/usage/hooks.ts` to `UsageReportKind`. The schedule
procedure still rejects `slo`/`incident` at the server, and `REPORT_KINDS` never offers
them; the page narrowing is the honest fix.)

No nav/shell change: the postmortem route is reached from the incident page
(`/inbox/incidents/{id}` → `/inbox/incidents/{id}/postmortem`).

### 6.5 Degraded paths

1. **SLO source unavailable** → stored `failed` report with the error and null
   content; download refuses with the reason.
2. **Incident source unavailable** → same failed row. A partial incident read still
   completes the report and records `coverage.notChecked`; `noteCount` stays `null`,
   not `0`.
3. **No SLO objectives measured** (read succeeded, no probes/deployments) → completed
   report with zero objectives (header-only CSV / empty JSON array), distinct from a
   failed read.
4. **Incident report truncation** → `coverage.truncated: true` after 500 incidents /
   20 pages; never silently complete.
5. **No postmortem** → `incidentPostmortemGet` returns `null`; the incident page offers
   "Create postmortem".
6. **Postmortem block unreadable** → incident detail adds `'postmortem'` to
   `notChecked`; the page says it could not be read instead of offering a duplicate
   create.
7. **Unknown incident** → create is refused with 404 before any row is written
   (validated through `IncidentService.head`).
8. **Report download** → browser Blob download of the stored text; a failed report
   refuses instead of returning an empty file.
9. **Concurrent edits** → a stale `expectedRowVersion` is 409; the user reloads.
10. **Non-operator sessions** → 403 for SLO/incident generation and local report
    download/delete; the usage screen omits the local list.

---

## 7. Validation

Run by the workers (targeted only):

| Command                                                                                                                                                                                  | Result                     |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| `cd apps/api/tier/runtime && bun --bun vitest run src/modules/automation`                                                                                                                | 8 files / 93 tests passed  |
| `cd apps/api/tier/project && bun --bun vitest run src/modules/project/services/environment-variable-rotate-scheduled.spec.ts src/modules/project/controllers/project.controller.spec.ts` | 2 files / 50 tests passed  |
| `cd apps/api/tier/identity && bun --bun vitest run src/modules/api-key src/route-guards.spec.ts`                                                                                         | 5 files / 29 tests passed  |
| `cd apps/api/tier/bff && bun --bun vitest run src/modules/inbox src/modules/usage`                                                                                                       | 10 files / 70 tests passed |
| `cd apps/dashboard && bun --bun vitest run "src/app/(app)/inbox"`                                                                                                                        | 2 files / 13 tests passed  |
| `cd packages/nest/schema && bun --bun vitest run src/ownership/table-ownership.spec.ts src/__tests__/global-migrations.spec.ts`                                                          | 2 files / 17 tests passed  |

Manager-run type-checks (after `build:types` for the schema and contract packages):

| Workspace                | Command                 | Result                                                                                                                                                  |
| ------------------------ | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/nest/schema`   | `bun check --no-script` | ✓ 126 files, no type errors                                                                                                                             |
| `apps/api/tier/runtime`  | `bun check --no-script` | ✓ 1,100 files, no type errors                                                                                                                           |
| `apps/api/tier/project`  | `bun check --no-script` | ✓ no type errors                                                                                                                                        |
| `apps/api/tier/identity` | `bun check --no-script` | ✓ no type errors                                                                                                                                        |
| `apps/api/tier/bff`      | `bun check --no-script` | ✗ remaining errors are **only** in `src/modules/billing/**` (B08, active workstream), not in B09 files                                                  |
| `apps/dashboard`         | `bun check --no-script` | ✗ remaining errors are **only** the two out-of-scope integration edits in §6.4 (`domains/usage/labels.ts`, `settings/usage/page.tsx`), not in B09 files |

No commit or push was made.

---

## 8. Summary of shared-file edits (checklist)

1. `packages/nest/schema/src/global/runtime/index.ts` — add `./runbook`, `./secret-rotation`.
2. `packages/nest/schema/src/global/platform/index.ts` — add `./incident-postmortem`.
3. `packages/nest/schema/src/ownership/table-ownership.ts` — add the 13 claims in §1.1
   **in the same change** as 1–2.
4. `packages/contracts/runtime/index.ts` — export/import/compose `runbookContract` and
   `secretRotationContract` (§2).
5. `apps/api/tier/runtime/src/app.module.ts` — import and register `AutomationModule` (§3).
6. `apps/dashboard/src/domains/usage/labels.ts` — add `slo`/`incident` to `KIND_LABEL`
   (§6.4); and narrow the two `kind` states in
   `apps/dashboard/src/app/(app)/settings/usage/page.tsx` (or widen the hook inputs).
7. Run `bun run build:types` in `packages/nest/schema` and
   `packages/contracts/runtime` after 1–4 so the service/BFF type-checks resolve the
   new subpaths from `dist/types`.
8. Optional: add `@deployer/project-contracts` + `@deployer/identity-contracts` to
   `apps/api/tier/runtime/package.json` and replace `rotation-peer.contracts.ts` with
   the shared contracts (§5.4).
