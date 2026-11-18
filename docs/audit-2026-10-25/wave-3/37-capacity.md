# 37 — Capacity journey: pressure → forecast → allocate → drain → rebalance → verify

Capacity is a **ledger with evidence**, not a page. The operator's question is
"can this fleet take the next workload, and what do I move when it can't?" —
asked once, answered by six steps that today live in four places, two of which
were deleted before their job was rehomed.

Wave 2 shipped the *shape* (Capacity tab, ceiling editor, static forecast,
lifecycle dialog) and lost the *loop*: nothing measures pressure, the two
forecast formulas disagree, granting a budget has no UI, approving a request
grants nothing, and a drain is a toast with no destination and no progress.

## The journey today

| Step | What the operator can do | Evidence | Break |
|---|---|---|---|
| **Pressure** | Nothing. Only the console host's own CPU/RAM appears in the verdict | `platform-verdict.ts:304-324` (`RESOURCE_PRESSURE_PERCENT`) | Links to `/analytics`, which has no node series. `fleetServerSummary.metrics` is never rendered anywhere. |
| **Forecast** | Read "what still fits" and the list footer sentence | `nodes/_utils/capacity.ts:38-76`; `nodes-view.tsx:415-446`; `node-capacity-tab.tsx:196-316` | `ceiling − reserved − largest`, but there is one allocation per node (`cluster.ts:263-265` unique index), so `largest == reserved` and headroom is `ceiling − 2 × budget`. A disabled allocation is subtracted although the summary excludes it (`fleet.repository.ts:118-150`). The API uses a third formula: `ceiling − thisAllocation` (`fleet.service.ts:223-246`). |
| **Allocate** | Set a ceiling (admin). Read the allocation table | `node-capacity-tab.tsx:45-194`, `:337-413` | `upsertAllocation` / `deleteAllocation` hooks exist and are imported nowhere; no shrink confirmation, no ceiling validation (`fleet.service.ts:300-340`). Admission approve/reject has no surface at all — `useFleetAdmissionRequests` is read only for a count (`dashboard-view.tsx:61,120`), and the inbox row says "Open nodes" / links `/dashboard/nodes` (`inbox-item-row.tsx:26`, `derive-attention-items.ts:131`). |
| **Drain / maintain** | Drain, pause, activate, promote, demote, remove with quorum arithmetic and task count | `node-actions-menu.tsx`, `node-lifecycle-dialog.tsx`, `node-lifecycle-guard.ts:98-164` | The confirmation never names a destination or its headroom; after the write there is no state change to watch (toast only, `:158-165`). Drained/paused is only the Engine badge (`node-engine-state.ts:20-22`), not the row's status; the fleet capacity line still counts drained nodes. |
| **Rebalance** | Nothing | `cluster` router has no force-update/rebalance (`fleet/modules/cluster/index.ts:533-561`) | Placement is only visible as a flat task table in `?tab=fleet` (`node-fleet-tab.tsx`). No "which node took the work" view. |
| **Verify** | Compare numbers by hand | `nodes-table.tsx:153-183` (reserved / ceiling) | No committed-vs-placed reconciliation, no history (`cluster_node_metrics` exists but its only writer, `persistNodeHeartbeat`, is called from nowhere; and it stores `cpuUsage = packetLossRatio`, `memoryUsage = 1 − reliabilityScore` — `system-mesh-cluster.repository.ts:423-433`). |

## 1. Modern direction

**One instrument, six readings.** Capacity is a *ledger row* — committed,
ceiling, headroom — printed in the same type as the node's identity, and a
decision queue ("over-committed", "no ceiling", "draining, 3 tasks left") above
it. Numbers are the interface; no gauges, no gradients, no invented geography.

- **Type:** editorial data typography. Every capacity figure is `tabular-nums`
  in a 12 px mono at two weights: the value `foreground`, the unit
  `muted-foreground`. The node name stays the only 14 px medium on the row.
- **Colour:** four semantic tones only — `muted` (no ceiling), `neutral`
  (committed), `warning` (≥ 80 % committed), `danger` (over-committed). Live
  usage, when it exists, is a second hairline on the same bar, never a second
  colour system. Mesh-proxy numbers are not coloured at all: they are labelled
  "heartbeat", not "CPU".
- **Density and structure:** one 44 px row per node in the fleet ledger, one
  hairline separator, no cards inside cards. A capacity bar is 2 px and 96 px
  wide, drawn from `committed/ceiling`; over-commit overflows with a tick at
  100 %. Ceiling and committed are printed as `6.0 / 8.0 vCPU · 12 / 16 GiB`.
- **Motion:** none for numbers; a discrete 120 ms width transition when a
  mutation lands, and a single "moved" count that ticks 12 → 9 → 0 during a
  drain. Reduced motion disables the transition, never the count.
- **Empty and unknown are designed states:** "no ceiling" is a row with a
  `Set a ceiling` affordance, not a dash; "usage unknown" names the reason
  ("the node agent reports no resource samples") instead of printing 0 %.
- **Mobile:** the ledger is read-only below `md`; editing ceilings and
  allocations is refused with a stated reason, not squeezed into nine inputs.

## 2. Page organisation

The job decides the surface: one fleet ledger, one node ledger, one admission
queue, no capacity page.

| Current | Target | Action |
|---|---|---|
| `/nodes` (Fleet only; `?tab` advertised in `route.info.ts:10`, read nowhere) | `/nodes?tab=fleet\|membership\|capacity` | **Implement** the advertised enum with nuqs (`history: 'replace'` for filters, `push` for tabs); the view currently has no search-param read (`nodes-view.tsx:114` is `useState`). |
| — | `/nodes?tab=capacity` | **New tab:** fleet ledger — every node's committed/ceiling, over-committed first, "no ceiling" grouped last, plus the `narrowest headroom` sentence moved out of the list footer (`nodes-view.tsx:415-446`). |
| — | `/nodes?tab=membership` | **New tab:** quorum band (managers reachable/total, majority, tolerates, writable), master, mesh roster. This is where `/dashboard/cluster` and `/dashboard/network/mesh` already redirect (`WithLegacyRedirects.ts:13,15`) — today to a tab that does not exist. Reads exist: `useClusterNodes`, `useClusterMaster`, `useIngress().mesh`. |
| `/nodes/[nodeId]?tab=capacity` | same, rewritten | **Keep:** forecast, allocation editor (not just ceiling), placement read-only, drain progress. |
| `/nodes/[nodeId]?tab=fleet` | `?tab=workloads` | **Rename** (cross-slice 13); drops the `StatStrip` (`node-fleet-tab.tsx:112-143`). |
| `/nodes/[nodeId]?tab=deployments` | folded into `workloads` | **Merge** (cross-slice 13/25). |
| deleted `/nodes/capacity` | — | **Do not restore.** Its three jobs land in the fleet ledger, the node Capacity tab, and `/nodes/admissions`. |
| — | `/nodes/admissions?status=pending` | **New route** (static segment resolves before `[nodeId]`; ids are UUIDs): one row per request with placement, note, requested budget, and a decision dialog that also writes the allocation. |
| Analytics | one "Fleet capacity" panel, later | **Deferred** until a real metrics writer exists (feature 6). No capacity chart today. |

Fact ownership: **ceiling** = node record (`nodes.setServerCapacity`); **committed**
= Σ enabled allocations (one row per node); **placed** = engine tasks
(`cluster.listTasks`); **pressure** = a metrics writer that does not exist yet.
Every surface reads those four; no page recomputes another's arithmetic.

## 3. Destructive actions

| Delete | Evidence | Why | Prerequisite |
|---|---|---|---|
| `capacityForecast`'s `− largest` term and `capacity.test.ts` cases that assert it | `capacity.ts:62-75`; `capacity.test.ts:6-30` | Double-counts the only allocation; `largest` is `reserved` by construction | Replace with `capacityLedger` (ceiling, committed, headroom, fits); port the negative-headroom case. |
| The capacity footer paragraph on the fleet list | `nodes-view.tsx:415-446` | A ledger sentence belongs on the ledger surface; it currently duplicates `node-capacity-tab` | `?tab=capacity` must ship first. |
| "Largest allocation" column in the forecast card | `node-capacity-tab.tsx:282-291` | There is exactly one allocation per node; the concept is empty | After the allocation editor lands, the card shows committed and the largest *service* only if service sizing exists. |
| `mesh-pulse-model.ts` + `MeshPulse.tsx` | mounted nowhere (`grep` finds only the model's own imports) | Dead fourth presence model; its health half duplicates `node-presence.ts` | None; delete with the presence consolidation (slice 13). |
| `StatStrip` in `node-fleet-tab` | `node-fleet-tab.tsx:112-143` | Top-of-tab KPI strip banned by `apps/web/AGENTS.md`; duplicates the table | Move counts into the card description. |
| `AttentionTarget` `'cluster'` and `'nodes-capacity'` | `platform-verdict.ts:175-238` | Both point at routes that no longer exist; "Capacity & admissions" is a dangling label (`breadcrumbs-model.ts:33`) | Repoint to `nodes` + `?tab=membership` and `nodes/admissions`; drop the two variants. |
| `RESOURCE_PRESSURE_PERCENT` verdict path to Analytics | `platform-verdict.ts:304-324` | It measures the console host, links to a page with no capacity chart, and reads as fleet pressure | Keep the signal, but label it "this console's host" and link `/nodes?tab=capacity`. |
| `?tab` enum in `route.info.ts` **or** the `useState` filter | `route.info.ts:10`; `nodes-view.tsx:114` | One of the two is lying about linkability | Implement the enum (above); filters move to URL with it. |

Not deleted: the four-state presence model, the quorum guard, the lifecycle
confirmation copy. They are the parts that already work.

## 4. New features & actions

| # | Capability | Value | Surface | Data / API | Effort | Depends on |
|---|---|---|---|---|---|---|
| 1 | **Fleet capacity ledger** | See every node's commitment in one screen and which node is the constraint | `/nodes?tab=capacity`; read-only bar in the Fleet list | `listServers` + `listAllocations` (exists); pure `capacityLedger` | S | formula fix |
| 2 | **Allocation editor** | A budget can finally be granted, prefilled and shrink-guarded | node `?tab=capacity` | `upsertAllocation` / `deleteAllocation` (exists, unwired); needs server-side ceiling check | S | #1 |
| 3 | **Admission queue + decision** | Restores approve/reject without restoring the deleted page; approve writes the allocation in the same action | `/nodes/admissions` | `listAdmissionRequests` / `resolveAdmissionRequest` (exists); extend resolve to upsert the allocation, or label it consent-only | M | #2 |
| 4 | **Drain wizard with destination + progress** | Draining stops being a guess: it names the tasks, the nodes that can absorb them, and shows them leaving | node header sheet; row `⋯` | `drainNode` + `listTasks` + ledger headroom (exists); poll/invalidate until moved = 0 | M | #1, #2 |
| 5 | **Placement read-out** | "Which services live here and how big are they" before evicting or shrinking | node `?tab=capacity`, collapsed task chips | `getNodeResources` / `listTasks` grouped by `nodeId` (exists) | S | — |
| 6 | **Node resource sampling** | The only honest "pressure": real CPU/RAM history per node | node `overview` sparkline + ledger live layer | New writer for `cluster_node_metrics` from engine stats; new `nodes.metricsHistory` read; fix the append-only join (`fleet.repository.ts:63-69`) | L | slice 13 hardware reads |
| 7 | **Rebalance service** | Move a service off a node without scaling it to zero | placement row action, replicated only | New `cluster.rebalanceService` (force update); absent for global with a `Hint` | S | contract |

Deliberately absent: no per-node charts before #6, no capacity planner, no cost
model, no autoscaling. A slider that writes nothing is the failure mode.

## 5. Implementation plan

**Phase 1 — one arithmetic (no UI).**
Add `packages/contracts/fleet` or `apps/web/.../capacity.ts` `capacityLedger({
ceiling, allocations })` → `{ committed, headroom, ratio, fits }`, where
`committed` is Σ enabled allocations and `fits(cpu, mem)` is the admission
predicate. Point `fleet.service.checkMyAdmission`, the node Capacity tab and the
list at it; delete the `− largest` term and its tests. Acceptance: the same node
reports the same headroom from `/nodes`, `/nodes/[id]?tab=capacity` and
`checkMyAdmission`.

**Phase 2 — the fleet ledger.**
Implement `?tab=` with the existing validated-enum pattern
(`[nodeId]/_models/node-tab.ts` is the model), add `capacity` and `membership`
views under `nodes/_components/`, move the footer sentence, mount the quorum
band from `useClusterNodes` + `useClusterMaster`. Acceptance: `/dashboard/cluster`
lands on a real membership view; a stale `?tab` falls back to `fleet`.

**Phase 3 — allocate.**
Add an allocation card to the node Capacity tab: mode, CPU, memory, max services,
enabled, prefilled from `listAllocations`; shrink below committed shows the
services over the new ceiling and requires confirmation; server rejects
`allocation > ceiling` with a typed error. Delete the read-only table's "max
services / enabled" duplication. Acceptance: granting, editing and removing a
budget needs no other page.

**Phase 4 — admissions.**
Add `/nodes/admissions` (page + `route.info.ts` + `layout.tsx`, then `dr:build`),
a per-row dialog holding its own note/placement/decision state, and repoint the
inbox row + BFF href (`derive-attention-items.ts:131`) from `/dashboard/nodes`.
If approve cannot yet write an allocation, the dialog says so and the row keeps
a "grant budget" follow-up. Acceptance: approving request A never carries
request B's note.

**Phase 5 — drain and verify.**
Extend `lifecycleConfirmation` with destination headroom (ledger per peer) and
replace the toast with a draining state on the node (tasks remaining, last
transition) driven by `listTasks` invalidation. Add the ledger-vs-placed strip
to `?tab=capacity`. Acceptance: after a drain, the node reads `Live · drained`
and the strip shows 0 placed tasks with no manual refresh.

## 6. Acceptance criteria

1. For one fixture and one clock, `/nodes?tab=capacity`, `/nodes/[id]?tab=capacity`
   and `checkMyAdmission` return the same `committed` and `headroom`; a node with
   one 2 vCPU allocation under an 8 vCPU ceiling reports 6, never 4.
2. `/dashboard/cluster` redirects once to a membership tab that renders manager
   reachability, majority and writability; no `?tab=` value is silently ignored.
3. Every capacity number is labelled either "committed" (a record) or "usage"
   (a measurement with `reportedAt`); when no writer has reported, the UI says
   "no samples", never 0 %.
4. A ceiling below committed refuses to save with the node name, both figures and
   the count of allocations over the new ceiling; the same rule holds in the API.
5. Granting, editing and removing an allocation are reachable from the node
   Capacity tab; a shrink requires confirmation; `isEnabled` is never
   overwritten implicitly.
6. An admission row is decided from a dialog that shows its own note and
   placement; an approve either creates the budget or states that it did not.
7. A drain confirmation names the moving task count and at least one destination
   node with enough headroom; the dialog refuses when none has headroom.
8. No route recomputes `ceiling − reserved − largest`; `grep -r "largest"` in the
   capacity path returns only the service-sizing label.

## Cross-slice notes

- **13 Nodes:** filters move to URL; presence gains a scheduling chip; the
  `workloads` rename removes a tab this slice would otherwise have to fill.
- **14 Membership:** owns the quorum band and roster; this slice only links to it
  and must not build a second cluster table.
- **25/42 Deployments:** "moved" needs deployment/task transitions; until task
  history exists the drain progress is a poll of current state, labelled
  "checked at".
- **26 Analytics:** the capacity panel waits for feature 6. Do not add a chart of
  the ledger — a commitment is not a time series.
- **32 Command center:** its admission row must link to `/nodes/admissions`, not
  the fleet; the host-CPU item is not fleet pressure.
