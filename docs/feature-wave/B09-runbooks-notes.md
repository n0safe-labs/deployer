# B09 — executable runbooks: integration notes

Branch `rewrite-v3`. Feature 1 of B09 (operations automation): a runbook entity with
manual / alert / incident / schedule triggers, curated ordered actions, approvals,
dry-run, per-action outcomes and retries, and an append-only audit trail.

**Status: applied in the B09-owned paths.** The runtime module is complete and its
tests pass; the remaining lines below are the shared-file edits the integrator must
apply (they were intentionally not made here). Nothing was committed or pushed.

- Migration slot owned by this workstream: **0143 ONLY** —
  `20261210170000_0143_runbooks`. Slots 0140–0142 (B05/B08) and 0144/0145 were not
  touched.
- No edit was made to `apps/api/tier/runtime/src/app.module.ts`,
  `automation/automation.module.ts`, `automation/rotation/**`, any schema/contract
  barrel, `table-ownership.ts`, the BFF, the dashboard, `infra/**`, or the root
  `package.json` / `bun.lock` / `turbo.json`.
- No dependency was added. The webhook uses the platform `fetch`; the cron parser is
  the existing `@deployer/capabilities/schedule` (`nextRunAt`).

---

## 1. Tables and ownership

| Table                 | Purpose                                                                | Written by                                 |
| --------------------- | ---------------------------------------------------------------------- | ------------------------------------------ |
| `runbooks`            | the trigger + policy (approval, retry cap, timeout, dry-run default)   | runtime management procedures              |
| `runbook_actions`     | the ordered action list (`position` 0-based, unique per book)          | runtime management procedures              |
| `runbook_runs`        | one execution, written BEFORE the first side effect                    | trigger / executor                         |
| `runbook_action_runs` | one action's row inside a run, with attempts and a typed outcome       | executor                                   |
| `runbook_approvals`   | the gate a run may need (pending/approved/rejected/expired)            | trigger / approval decision / clock reaper |
| `runbook_events`      | append-only audit trail (create/update/trigger/approval/action/status) | every writer above                         |

`organization_id` is the tenant boundary on `runbooks` and is copied to
`runbook_runs` at trigger time. `project_id` is text (matching the project tier's
id shape), `service_id` is a uuid FK to `services(id)` with `ON DELETE CASCADE`.
`runbook_action_runs.action_id` and `runbook_runs.approval_id` are deliberately
plain columns (not FKs) so a deleted action or a circular run↔approval reference
does not rewrite history.

### 1.1 `packages/nest/schema/src/ownership/table-ownership.ts`

Place in the **runtime** section, after `docker_image_security_scan_history` (or
anywhere in the runtime block):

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
```

The ownership spec reads the `../global` barrel, so **add the barrel line in the
same change** (§1.2). If only the barrel is added, `table-ownership.spec.ts` fails
with these six unclaimed tables; if only the ownership lines are added, it fails
with six stale claims.

### 1.2 Schema barrel

`packages/nest/schema/src/global/runtime/index.ts` — add one line (the file is
shared; this was not edited here):

```ts
export * from './runbook'
```

`packages/nest/schema/src/index.ts` needs **no** edit: it re-exports the global
barrel. After the line, run `bun run build:types` in `packages/nest/schema` so the
runtime resolves `@deployer/nest-schema/global/runtime/runbook` from
`dist/types/global/runtime/runbook.d.ts`.

### 1.3 Migration

`packages/nest/schema/migrations/global/20261210170000_0143_runbooks/migration.sql`
is hand-written and idempotent (`CREATE TABLE/INDEX IF NOT EXISTS`, named CHECK
constraints, `gen_random_uuid()`). It matches the drizzle file exactly. It was
**not** produced with `db:global:generate` (that would allocate a new slot).

---

## 2. Contract

`packages/contracts/runtime/modules/automation.ts` exports:

- schemas: `runbookSchema`, `runbookActionSchema`, `runbookRunSchema`,
  `runbookActionRunSchema`, `runbookApprovalSchema`, `runbookEventSchema`,
  `runbookRunDetailSchema`, `runbookCreateBodySchema`, `runbookUpdateBodySchema`,
  `runbookReplaceActionsBodySchema`, `runbookActionInputSchema`;
- contracts: `runbookListContract`, `runbookGetContract`, `runbookCreateContract`,
  `runbookUpdateContract`, `runbookDeleteContract`, `runbookListActionsContract`,
  `runbookReplaceActionsContract`, `runbookTriggerContract`,
  `runbookSystemTriggerContract`, `runbookApproveContract`, `runbookRejectContract`,
  `runbookListRunsContract`, `runbookGetRunContract`, `runbookCancelContract`;
- the router `runbookContract`.

The controller imports the subpath
`@deployer/runtime-contracts/modules/automation`, so **no barrel edit is needed**
for the service to compile or serve. Run `bun run build:types` in
`packages/contracts/runtime` before the runtime type-check, so the subpath resolves
from `dist/types/modules/automation.d.ts`. If a client should bind the composed runtime
router, add to `packages/contracts/runtime/index.ts` (shared file, not edited):

```ts
export * from './modules/automation'
```

```ts
import { runbookContract } from './modules/automation'
```

```ts
runbooks: typeof runbookContract
```

```ts
    runbooks: runbookContract,
```

(`runtimeContract`'s type annotation and `oc.router({ … })` respectively.)

Routes: `GET/POST /runbooks`, `GET/PATCH/DELETE /runbooks/{id}`,
`GET/PUT /runbooks/{id}/actions`, `POST /runbooks/{id}/run` (manual),
`POST /runbooks/{id}/trigger` (system actor), `POST /runbooks/{id}/runs/{runId}/approve`,
`…/reject`, `GET /runbooks/{id}/runs`, `GET /runbooks/{id}/runs/{runId}`,
`POST /runbooks/{id}/runs/{runId}/cancel`.

---

## 3. Runtime registration

The module is `class RunbooksModule` in
`apps/api/tier/runtime/src/modules/automation/runbooks/runbooks.module.ts`. Worker B
owns the parent `automation.module.ts`; it only has to import and list it:

```ts
import { RunbooksModule } from './runbooks/runbooks.module'

// inside AutomationModule's imports:
RunbooksModule,
```

Worker B's `AutomationModule` is then registered in
`apps/api/tier/runtime/src/app.module.ts` like every other domain module:

```ts
import { AutomationModule } from './modules/automation/automation.module'

// inside RuntimeServiceModule's imports:
AutomationModule,
```

The module imports `DatabaseModule`, `ProjectCoreModule`, `CoreDockerModule` and
`DeploymentDomainModule`; provides `RuntimeDb`, the repository, the executor, the
service, the dispatch port and the schedule clock; and registers
`RunbookController`.

---

## 4. What is wired to a real path

| Action        | Real path                                                                                                                                                                         | Outcome recorded                                              |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `restart`     | `DockerEngine.containers.listByDeployment(latest successful deployment)` then `containers.restart(id)` for every running container                                                | deployment id, restarted ids/names, per-container refusals    |
| `redeploy`    | `DeploymentService.triggerDeploymentAsSystem({ serviceId, environmentId or environment }, 'runbook/<id>')` through `RunbookDeploymentPort`                                        | queued deployment id, environment, status                     |
| `scale`       | the swarm path `DeploymentScaleService.scale` wraps: latest success → `resolveSwarmServiceName(metadata.swarmIdentity)` → `DockerEngine.swarmServices.scale(name, replicas)`      | service name, running replicas before/after, target           |
| `rollback`    | `DeploymentService.rollbackDeployment(from, target, null, reason, 'operator')` through `RunbookDeploymentPort`; target is the configured id or the previous successful deployment | from/target/rollback deployment ids                           |
| `run_command` | `DockerEngine.exec.capture(containerId, ['/bin/sh', '-lc', command])` with the action/runbook timeout                                                                             | container id, exit code, bounded+redacted output              |
| `webhook`     | real `fetch` (method/headers/body), redirect refused, Effect timeout aborts the request                                                                                           | status code, `ok`, redacted headers, bounded response preview |

The executor is sequential in `position` order. Each action row is written before the
attempt, updated with `attempts` + the typed outcome, and an event is appended per
attempt and per action. `continue_on_failure` decides whether the next action runs;
the remaining actions are recorded as `skipped` (never omitted).

`redeploy` uses the deployment service's **system** trigger, which has no session to
check membership for; the run was authorized when the runbook was triggered.
`rollback` has no system variant, so it passes operator authority explicitly for the
same reason — the verified system actor is the caller, and the runbook is the
authorization.

**Unsupported, persisted as `unsupported` (not success):**

- `scale` on a deployment with no swarm identity (a plain-container deployment).
- an unknown action kind (defensive; the CHECK constraint prevents it).

Everything else that cannot be performed is a typed `failed` outcome with the
reason: no successful deployment, no running container, no resolvable environment,
no rollback target, non-2xx webhook, non-zero command, timeout, missing approval.

`DeploymentScaleService` is **not exported** by `DeploymentDomainModule`, so the
scale action calls the swarm path it wraps directly (the instruction explicitly
allowed this). Using the service class would have required an out-of-scope export
edit; none was made.

`ScheduleExecutor` is not exported by `SchedulesModule` (and importing that module
would start a second schedule clock), so `run_command` uses the docker exec surface
instead of a one-shot container. This is a real execution path, with the caveat in
§7.

---

## 5. Approval semantics

- `approval_required` + non-empty `approver_user_ids`: the run is created
  `pending_approval`, one `runbook_approvals` row is created with an expiry
  (`trigger_config.approvalTtlSeconds`, default 3600 s), and **nothing is
  dispatched**.
- `approve` is allowed only for a listed approver, on a pending, unexpired
  approval; it records the decision and transitions the run to `queued`, then
  dispatches. `reject` records the decision and cancels the run.
- `approval_required` + empty approvers: the run is created `failed` with
  `error = "approval_unavailable: …"`; no approval row, no dispatch.
- Expiry is evaluated, not merely displayed: `getRun` / `listRuns` settle a stale
  pending approval (approval `expired`, run `cancelled`), `approve` refuses it, and
  the schedule clock reaps every expired pending approval each cycle.
- A dry run bypasses approval: it has no side effect.

---

## 6. Schedule / alert / incident triggers

- **Schedule**: `trigger_kind = 'schedule'` and
  `trigger_config = { expression, timezone }` (5-field cron + IANA zone). The clock
  (`RunbookScheduler`) holds the named advisory lease
  `runtime/runbook-schedules`, sleeps until the next occurrence, and fires one due
  slot. The slot is written to `runbook_runs.summary.scheduledFor`; the repository
  refuses a second run for the same slot and the anchor is the run's own creation
  time. Catch-up is not replayed: the first missed slot fires once, later missed
  slots are skipped. A disabled/invalid book is not fired (the management read
  reports the parse refusal as `warning`).
- **Alert / incident**: the trigger config is stored (including an optional
  `dedupeKey`) and `POST /runbooks/{id}/trigger` accepts
  `{ trigger: 'alert' | 'incident', reason, dedupeKey? }` from a
  `requireSystemActor('runtime')` caller. The runbook's `trigger_kind` must match
  the body, an active run with the same dedupe key is returned instead of starting
  a second one, and the configured dedupe key (when present) must match.

---

## 7. Degraded paths (explicit)

1. **No alert/incident dispatcher is wired.** The endpoint and the stored trigger
   config are ready; the BFF alert evaluator / incident service must call it with a
   signed system actor. Nothing subscribes automatically in this change.
2. **No approvers.** A book may be saved with `approval_required` and an empty list;
   the read shows a warning and every trigger persists `approval_unavailable`
   (`failed`) instead of parking forever. This is deliberate, not a silent allow.
3. **Approval expiry while the process is down.** The reaper runs in the schedule
   clock; if no replica runs, an expired approval stays `pending` until the next
   read or clock cycle. It still cannot be approved after its deadline (the decision
   checks the clock first).
4. **Approver authority is double-gated.** The management controller requires a
   platform role (`superAdmin`/`admin`/`operator`) and the service asserts project
   access for a service/project book. An approver must satisfy both. An
   organization-level book has no project to delegate, so the platform role is the
   authority.
5. **`run_command` needs a running container.** It does not create a one-shot
   container; with no running container of the latest successful deployment it is a
   typed `failed`. A timeout is recorded as `timedOut: true`, but Docker exec has no
   kill: interrupting the API call does not guarantee the in-container process
   stopped. Prefer commands with their own timeout.
6. **`restart` needs a running container.** A successful deployment with zero running
   containers is `failed`, not a no-op success.
7. **`redeploy` needs an environment.** The action config may name one; otherwise the
   latest successful deployment's environment is used. If neither exists, it is
   `failed`.
8. **`rollback` needs a target.** Configured `targetDeploymentId`, or the previous
   successful deployment. A rollback the deployment service refuses (missing sealed
   manifest, pruned image, wrong service) is persisted with the refusal message.
9. **`scale` is swarm-only.** A plain-container deployment is `unsupported`.
10. **Webhook reachability.** A timeout/refused connection is `failed` with the
    reason; a non-2xx is `failed` with the status code. Redirects are not followed.
11. **Secrets in stored config.** `runbook_actions.config` holds the webhook headers/
    body and the command needed to execute; the database row is the secret boundary.
    API reads redact webhook headers/body and the command, and stored output is
    bounded/redacted. There is no field-level encryption in this change.
12. **Events cascade.** `runbook_events` are append-only through the app (no update/
    delete API) but the FK cascades when the book or run is deleted, matching the
    table specification.
13. **Schedule clock requires the module.** If `AutomationModule` does not import
    `RunbooksModule`, no clock runs and no schedule fires. The alert/incident
    endpoint still works.
14. **The executor uses the node's local Docker engine.** `restart`, `scale` and
    `run_command` address the engine this replica is connected to; a container that
    lives on another mesh node is not reached (the schedule runner has the same
    node-local surface). The action is then `failed` with the engine's reason, not a
    silent success.

---

## 8. Validation performed

From `apps/api/tier/runtime`:

| Command                                                                                   | Result                                                              |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `bun --bun vitest run src/modules/automation/runbooks`                                    | ✓ 5 files, 62 tests passed                                          |
| `cd packages/nest/schema && bun --bun vitest run src/__tests__/global-migrations.spec.ts` | ✓ 4 tests passed (0143 is listed, ordered, and has no loose `.sql`) |
| `bun fmt --check` on the new files                                                        | ✓ clean after `bun fmt` on the owned paths                          |

Not run (per the workstream protocol): `bun check`, `tsc`, `eslint`, turbo, the
repo-wide gate, and `db:global:generate`. No migration was applied to a database and
no dev stack was restarted.
