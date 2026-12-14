# E05 integration — operator attention

What the primary must wire after this bundle. Nothing in this list was edited by
the bundle manager; every snippet was copied from the tree at the time of
writing. Migration slots are **0221–0223** (renumber into the wave's monotonic
sequence before the final migration pass; the directory prefixes are
`20261216010000`, `20261216010100`, `20261216010200`).

Definition of done for this bundle:

- a maintenance window is persisted, suppresses only fault-shaped
  notifications, records every fault and every suppression decision, refuses an
  overlapping window on the same scope with a typed code, and is visible on the
  inbox and on the affected service;
- the operator brief answers "what changed since I was last here" from the
  stored last-seen mark and says so when there is no earlier visit;
- queue ownership, age and snooze-with-who-and-why are persisted per row and
  per person, and snooze expiry is computed on the server.

## What this bundle shipped (no wiring needed to compile)

Backend, BFF:

- `packages/schema/src/global/platform/attention-item.ts` — `owner_user_id`,
  `snoozed_by_user_id`, `snooze_reason`, owner index, widened shared-state check,
  snooze-actor check.
- `packages/schema/src/global/platform/maintenance-suppression.ts` — the
  fault/suppression ledger (`maintenance_window_suppressions`).
- `packages/schema/src/global/platform/operator-brief-mark.ts` — one mark per
  operator (`operator_brief_marks`).
- `packages/contracts/bff/modules/inbox.ts` — `ownerUserId/ownerName/
snoozedByUserId/snoozedByName/snoozeReason` on the v2 row, `owner` list filter
  (`all|mine|unassigned`), `inbox.attentionAssign`, `inbox.attentionSnooze`.
- `packages/contracts/bff/modules/attention.ts` — `maintenanceContract`
  (`overview` GET `/maintenance/windows`, `create` POST `/maintenance/windows`)
  and the suppression policy in the payload.
- `packages/contracts/bff/modules/brief.ts` — `briefContract` (`get` `/brief`,
  `ack` `/brief/ack`), five sections, `firstVisit`, per-section `ok/reason`.
- `apps/api/shared/src/core/modules/notifications/maintenance-rules.ts` —
  `maintenanceSuppressionCategoryOf`, `isMaintenanceSuppressible`,
  `maintenanceWindowOverlapProblems`, policy constants.
- `apps/api/shared/src/core/modules/notifications/dispatcher.ts` — both
  suppression points gate on the policy and write one ledger row per dispatch
  decision; hard/unknown events fall through and deliver.
- `apps/api/shared/src/core/modules/notifications/control.repository.ts` —
  `recordMaintenanceSuppression`, `listMaintenanceSuppressionsSince`.
- `apps/api/tier/bff/src/modules/attention/**` — ownership controller/module,
  maintenance controller/service/repository/module, repository/model/queue
  changes, specs.
- `apps/api/tier/bff/src/modules/brief/**` — the brief module.

Dashboard:

- `apps/dashboard/src/domains/inbox/**` — assign/snooze hooks, maintenance
  direct client + hooks, invalidations.
- `apps/dashboard/src/app/(app)/inbox/**` — owner filter and column, age
  column, assign sheet, snooze dialog, maintenance strip, snoozed-by line.
- `apps/dashboard/src/domains/board/**` — brief client, hooks, model, panel.

## (a) Schema barrel — `packages/schema/src/global/platform/index.ts`

Append verbatim:

```ts
export * from './maintenance-suppression'
export * from './operator-brief-mark'
```

(`attention-item` is already exported.)

## (b) Table ownership — `packages/schema/src/ownership/table-ownership.ts`

Next to `maintenance_windows: 'identity',` (~L160):

```ts
    // E05: the fault/suppression ledger the notification dispatcher writes at
    // the maintenance point and the inbox/service maintenance read counts.
    maintenance_window_suppressions: 'bff',
```

Next to `attention_items: 'bff',` (~L454):

```ts
    // E05: one last-seen mark per operator, written only by the brief's ack.
    operator_brief_marks: 'bff',
```

## (c) Contract barrel — `packages/contracts/bff/index.ts`

Imports (near `import { boardContract } from './modules/board'`):

```ts
import { maintenanceContract } from './modules/attention'
import { briefContract } from './modules/brief'
```

In `BffContractShape`, near `inbox: typeof inboxContract`:

```ts
brief: typeof briefContract
maintenance: typeof maintenanceContract
```

In the `bffContract` router, near `inbox: inboxContract,`:

```ts
    brief: briefContract,
    maintenance: maintenanceContract,
```

In the `export *` block (the `attention` module is already exported):

```ts
export * from './modules/brief'
```

After this wiring the dashboard may switch its two domain-owned direct clients
(`domains/inbox/maintenance-client.ts`, `domains/board/operator-brief-client.ts`)
to `orpc.maintenance.*` / `orpc.brief.*`; not required for correctness, and the
direct clients keep the domains compilable before the barrel lands.

Rebuild the contract package's types once, so the central client sees the new
routers: `cd packages/contracts/bff && bun run build:types` (package-local; the
root `build:types` and turbo stay the primary's heavy gates).

## (d) App wiring — `apps/api/tier/bff/src/bff.module.ts`

Imports (near `import { InboxModule } from './modules/inbox/inbox.module'` and
`import { BoardModule } from './modules/board/board.module'`):

```ts
import { AttentionMaintenanceModule } from './modules/attention/attention-maintenance.module'
import { AttentionOwnershipModule } from './modules/attention/attention-ownership.module'
import { BriefModule } from './modules/brief/brief.module'
```

In the `SCREENS` array, near `InboxModule,`:

```ts
        AttentionMaintenanceModule,
        AttentionOwnershipModule,
        BriefModule,
```

Order matters only for readability: `AttentionOwnershipModule` implements
procedures already declared on `inboxContract`, so registering it makes
`/inbox/attention/assign` and `/inbox/attention/snooze` live;
`AttentionMaintenanceModule` and `BriefModule` need (c) to be reachable.

## (e) Overlap refusal for the existing settings editor

`apps/api/tier/bff/src/modules/notifications/services/maintenance.service.ts`
still does not refuse an overlap; only the E05 `create` path does. Apply this in
`create`, after `maintenanceWindowProblems(...)` has passed and `write` is in
scope; also in `update`, after merging
(`const merged = mergeWrite(existing, input)`) and substituting `merged` for
`write` below:

```ts
import { maintenanceWindowOverlapProblems } from '@deployer/shared/core/modules/notifications/maintenance-rules'
```

```ts
const windows = yield * repository.listMaintenanceWindows()
const overlap = maintenanceWindowOverlapProblems(
    definitionOfWrite(write),
    windows.map(maintenanceWindowDefinitionOf)
)
if (overlap.length > 0)
    return (
        yield *
        Effect.fail(invalid(overlap[0] ?? 'overlapping maintenance window'))
    )
```

The overlap rule is: enabled windows on the same scope (platform; same
`projectId`; same `serviceId`; same `nodeId`) must not overlap. One-off/one-off
is a half-open interval test; recurring/recurring is a local `[start,end)`
weekday-range test that includes the overnight tail; one-off/recurring walks the
one-off for eight days and refuses conservatively beyond that. It is a refusal
of provable overlap, not a calendar solver — stated in the code comment.

## (f) Board mount — `apps/dashboard/src/app/(app)/page.tsx`

```tsx
import { OperatorBriefPanel } from '@/domains/board/components/operator-brief-panel'
```

In the left column, after `<ReleaseActivityPanel />` (~L339):

```tsx
                    <ReleaseActivityPanel />
                    <OperatorBriefPanel />
```

The panel reads on open/focus only, acknowledges the mark once per mount after a
successful read, and deliberately does not invalidate its own query — a write
that advanced the mark would otherwise replace the delta with an empty window.

## (g) Service-page mount — `apps/dashboard/src/app/(app)/services/[serviceId]/page.tsx`

```tsx
import { ServiceMaintenanceStrip } from '@/app/(app)/inbox/_components/maintenance-strip'
```

After the closing `</PageHeader>` and before `<ServiceTabs serviceId={serviceId} />`
(~L832):

```tsx
            <ServiceMaintenanceStrip serviceId={serviceId} />
            <ServiceTabs serviceId={serviceId} />
```

It renders nothing when no active window matches the service; a failed read
renders "Maintenance status not checked" with Retry, never an empty success.

## (h) Required edit outside this bundle's ownership (test fake only)

`apps/api/tier/bff/src/modules/activity/services/watch-delivery.consumer.spec.ts`
implements `AttentionItemRepositoryShape`, which gained three methods. Add to
the `repository` fake (~L55):

```ts
        findOwnRow: () => Effect.succeed(null),
        assignOwner: () => Effect.succeed('missing' as const),
        setSnooze: () => Effect.succeed('missing' as const),
```

The same three lines were already added to the owned
`apps/api/tier/bff/src/modules/attention/services/attention-inbox.consumer.spec.ts`
(together with the row's `ownerUserId/snoozedByUserId/snoozeReason` fields).

## (i) Tables, slots, surfaces

| Slot | Migration                                     | Table / change                                                                                      | Writer                                | Readers                                |
| ---- | --------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------- | -------------------------------------- |
| 0221 | `20261216010000_0221_maintenance_suppression` | `maintenance_window_suppressions`                                                                   | BFF dispatcher (shared notifications) | inbox/service maintenance overview     |
| 0222 | `20261216010100_0222_operator_brief_marks`    | `operator_brief_marks`                                                                              | BFF brief `ack`                       | BFF brief `get`                        |
| 0223 | `20261216010200_0223_attention_ownership`     | `attention_items` + `owner_user_id`, `snoozed_by_user_id`, `snooze_reason`, owner index, two checks | BFF attention                         | inbox queue, bell, brief faults, Board |

No new dashboard route, no shell/nav change, no new access ledger entry, no new
cron or polling.

## (j) Semantics worth keeping

Maintenance windows:

- Suppressible (`fault`): `deployment.failed|succeeded`, `service.down`,
  `node.down`, `node.silent`, `mesh.link.down|relayed`, `mesh.handshake.stale`,
  `certificate.expiring|expired`, `platform.health.down`, `backup.failed`.
  Recovery counterparts are also suppressible: `deployment.recovered`,
  `service.up`, `node.up`, `mesh.link.up`, `certificate.renewed`,
  `platform.health.up`.
- Never suppressible (`hard`): `approval.requested`, `approval.expiring`,
  `on_call.escalated`, `api_token.expiring`, `api_token.expired`,
  `node.workloads.evacuated`. Why: an approval and an escalation are decisions
  and pages that a window cannot answer; token expiry is a credential-security
  failure whose silence widens the blast radius; an evacuation needs an
  operator action. An unknown event type defaults to **delivered** — the
  platform cannot vouch that it is fault-shaped.
- A hard/unknown event during a window is delivered and the refusal is recorded
  in the ledger with `suppressed: false`. An ad-hoc silence is a separate,
  explicit operator action evaluated after maintenance and is not weakened.
- Every suppressible decision writes exactly one ledger row; the per-channel
  delivery rows remain authoritative for transport. A ledger write failure is
  logged and never blocks delivery.
- Every fault that reaches the dispatcher is recorded in that ledger even when a
  window suppresses it or there is no channel to deliver to. A suppressed fault
  opens no notification incident (no page, so no incident thread); the ledger row
  is the fault record, and the attention consumers keep writing their own rows
  for the event families they cover.

Ownership/snooze:

- `owner_user_id` lives on the shared row (visible to every operator) or on a
  personal row for personal items (watch deliveries). Assigning a personal row
  that is not the caller's answers `AttentionRowNotFoundError`.
- An assignee id that identity cannot confirm is `AttentionAssigneeInvalidError`
  — never an invented name. A failed name read for the list degrades the name
  to null, not the row. The directory is read through an optional
  `ScreenReadService` lookup: in a module that provides `AttentionService` but
  no directory provider (the legacy `InboxModule`), an assign is refused rather
  than stored unverified; `AttentionOwnershipModule` provides the directory.
- Snooze stores who (session caller) and why; a past `until` is
  `AttentionSnoozeInvalidError`, a far one is clamped to 24 h, and the
  open/snoozed split is computed on the server clock, so a stale client cannot
  resurrect a row early. Blocking rows stay unquietable.
- The legacy `/inbox/snooze` remains reason-less for old clients and clears the
  actor; the dashboard uses `/inbox/attention/snooze`.

Brief:

- Window is `[mark.last_seen_at, now)`; `ack` takes no client time and is the
  only writer. No mark → `firstVisit: true`, `window: null`, every section
  carries "no earlier visit recorded" and is not queried.
- Each section is `ok:false` with the server's reason when its source fails;
  `total` is an exact count and `items` is capped at 10. `empty` is only ever
  claimed when every section answered and every total is zero.

## (k) Commands this bundle actually ran

From `/Users/mathis/.local/share/opencode/worktree/dwave` unless noted:

| Command                                                                                                                                                                                                                                                                                         | Result                                                                                                                                 |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `bun check --no-script` on the three schema files, three contract files, `apps/api/shared/src/core/modules/notifications`, `apps/api/tier/bff/src/modules/attention`, `.../brief`, `apps/dashboard/src/domains/inbox`, `apps/dashboard/src/app/(app)/inbox`, `apps/dashboard/src/domains/board` | ✓ 644 files, 5 projects, no errors                                                                                                     |
| `cd apps/api/tier/bff && bun --bun vitest run src/modules/attention src/modules/brief`                                                                                                                                                                                                          | 13 files, 79 tests passed                                                                                                              |
| `cd apps/api/shared && bun --bun vitest run src/core/modules/notifications`                                                                                                                                                                                                                     | 17 files, 224 tests passed                                                                                                             |
| `cd apps/dashboard && bun --bun vitest run "src/app/(app)/inbox" src/domains/inbox src/domains/board`                                                                                                                                                                                           | 5 files, 40 tests passed                                                                                                               |
| `cd packages/schema && bun --bun vitest run src/__tests__/global-migrations.spec.ts`                                                                                                                                                                                                            | 4 tests passed                                                                                                                         |
| `bun --bun scripts/check-access-requirements.ts`                                                                                                                                                                                                                                                | OK                                                                                                                                     |
| `bun --bun scripts/check-dashboard-polling.ts`                                                                                                                                                                                                                                                  | PASS, no new polling                                                                                                                   |
| `bun --bun scripts/check-contract-errors.ts`                                                                                                                                                                                                                                                    | OK, 1749 procedures                                                                                                                    |
| `bun --bun scripts/check-contract-implementations.ts`                                                                                                                                                                                                                                           | OK, 1719 procedures implemented                                                                                                        |
| `bun fmt --check` on every changed source path                                                                                                                                                                                                                                                  | clean (four pre-existing generated `route.info.ts` files under `(app)/inbox/**` are unformatted in the base tree and were not touched) |
| `cd packages/contracts/bff && bun run build:types`                                                                                                                                                                                                                                              | ok, 6 entries                                                                                                                          |

Degraded paths accepted: a brief mark read failure fails the whole brief (no
window can be computed); a section failure degrades that section only; identity
read failures degrade display names to null; the maintenance overview counts
only the last 7 days and never invents a suppression row; the settings editor's
overlap refusal lands with snippet (e), until then only the typed E05 create
path refuses overlaps.
