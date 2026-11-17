# 13 — Nodes: fleet list and node workspace

Baseline: wave 2 shipped the route cut, lifecycle actions and a first status/identity
split, but left `/nodes` with two tab systems, a dead page descriptor and no
allocation editor, and `/nodes/[id]` with five tabs and two status vocabularies.
This slice proposes the modern surface on that code.

## 1. Modern direction

**One machine, one line, one bar.** A node is a number: headroom, age, tasks. The
list is a table because the job is comparison and risk sorting, not browsing. Cards
are the phone projection of the same rows below `md`, never a desktop toggle.

Type and density: 13 px body, 12 px labels, `tabular-nums` on every figure, ids in
`font-mono` with one copy affordance. Row 36 px, one hairline separator, no zebra,
no per-row card, sticky header. Columns `Node · Status · Capacity · Seen · ⋯`; the
whole row is a link, so "Open" is not a column (today it is one of eight,
`nodes-table.tsx:110-119`).

Status is a dot plus a word, not a pill: `live` ok, `stale` warn, `drained|paused`
pending, `down` danger **except** when the registry says `revoked` — then muted,
because a removed machine is a record, not an incident. `suspect` has no mapping
today and must render warn, never the raw enum.

Capacity cell: `4.0 / 8.0 vCPU` and `6.0 / 16.0 GB` over a 96 px bar — reserved
solid, ceiling track, plus a 2 px live tick at `cpuUsage` when `metrics` exists.
That tick is the only real measurement the platform holds
(`fleetServerSummarySchema.metrics`, one snapshot, unrendered today); everything
else is arithmetic and must say so.

Motion: 120 ms row hover, no looping pulse, one animation on `stale → live`, both
removed under reduced motion. No map, no coordinates: the mapping job is Network's,
and the fabricated one is already deleted.

## 2. Page organisation

```
/nodes                        ?tab=fleet | membership        (default fleet)
/nodes/[nodeId]               ?tab=overview | capacity | workloads | settings
```

| Current | Target | Action |
|---|---|---|
| `/nodes`, descriptor declares `fleet\|membership\|capacity` (`route.info.ts:9-11`), nav renders one item (`nodes-nav.tsx:9-16`) | `/nodes?tab=fleet` | keep; nav gains its second item from the descriptor |
| — | `/nodes?tab=membership` | **hand to slice 14** (quorum, master, roster); slot reserved |
| `[nodeId]` five tabs: overview, capacity, deployments, fleet, configuration (`node-detail-view.tsx:219-229`) | four: overview, capacity, workloads, settings | merge `deployments` + `fleet` → `workloads`; rename `configuration` → `settings` |
| `/nodes/capacity`, `/nodes/diagnostics` | — | stay deleted; do not resurrect as tabs |
| `/nodes/join-requests` | — | **do not create**; admissions consolidate in `/operations?type=admission` (§3) |

`workloads` = services + tasks (today's `NodeFleetTab`) with the node's deployment
runs as a third section, one vocabulary ("task", "replica"). `settings` = labels,
platform role, ingress, local config, danger zone. The enum is `node-tab.ts:10-16`;
a stale `?tab=fleet` keeps falling back to Overview.

**Fleet list, top to bottom.** `PageHeader` with the arithmetic sentence (n live /
n registered · narrowest headroom), `Add node` and `⋯`; one quorum line from
`clusterSnapshot` (`Managers 1 of 1 · changes allowed`, or `quorum lost`). Filter
chips `All · Live · Stale · Down · Drained` with counts in the URL, not `useState`
(`nodes-view.tsx:114`). The table, risk-sorted: down → stale → drained → live →
this node last. Footer: one sentence of roll-up; the six-line "Static forecast."
paragraph (`nodes-view.tsx:415-446`) becomes a header `title`.

**Node workspace.** Header: name, state word, scheduling chip, 8-char id copy,
hostname, swarm id secondary. Delete the duplicated `ScopeLabel scope="node"`
(`node-detail-view.tsx:201-206`) — the route is already the node. Primary action is
the inverse of current scheduling (`Drain` / `Activate`); `⋯` holds Pause,
Promote/Demote, Remove. Overview answers, in order: is it here (presence, last seen,
heartbeat age), what is it (engine `capacity.nanoCpus` / `memoryBytes`), what is
reserved (one line linking to Capacity), what runs here (task count → Workloads).
Delete the "Identity and registry" card (`node-overview-tab.tsx:80-115`): five of
its six rows repeat the header or the badge.

**Empty and first-node state.** Zero nodes: full-page `EmptyState` whose one action
opens the join sheet, plus "a fleet is one machine to start". One node: not a
one-row table with a caveat banner — the first-run band, with the join flow's own
three stages as a checklist, the fact that draining the only node moves nothing,
and `Create a project` as the next action. Two or more: the table. The one-node
note stays header metadata.

## 3. Destructive actions

| Delete | Evidence | Why | Prerequisite |
|---|---|---|---|
| `capacity` as a list tab | `route.info.ts:9-11`; nothing reads it | Promises a page that no longer exists | none |
| `nodes-nav-live.tsx` + `ssr:false` shim | `layout.tsx:22` | Exists only so a one-item nav can hide on a child route; URL tabs need no `usePathname` | nav becomes href-based |
| `presence-badge`, `engine-badge`, `node-engine-state`, `node-presence` | `node-engine-state.ts:21` folds `pause` into `drained` | Two vocabularies for one machine; the exact N-07 defect | one `node-status.ts` with a fixture table |
| `deployments` + `fleet` tabs as separate surfaces | `node-detail-view.tsx:222-225` | Same question, three tables | `workloads` sections agreed |
| Duplicate allocation table in Overview | `node-overview-tab.tsx:146-196` vs `node-capacity-tab.tsx:368-411` | Owner tab already renders it | Capacity owns it |
| `StatStrip` in `NodeFleetTab` | `node-fleet-tab.tsx:112-143` | Two of its five numbers are swarm-wide, not this node's | counts move to section headers |
| "QR" block + process-restart paragraph in the join dialog | `add-node-dialog.tsx:288-298`, `:338-344` | Eight lines saying what is not done | none |
| "Working with a node" card | `node-config-tab.tsx:312-334` | Three paragraphs telling the operator where the tabs are | none |
| `ScopeLabel` + back link on the detail page | `node-detail-view.tsx:182-207` | The shell owns the trail | slice 05 lands breadcrumbs |
| "Static forecast." footnote | `nodes-view.tsx:415-446` | Method essay under a table | tooltip on the header |

**Admissions: merge, do not build.** `/nodes` has no admission surface, yet the
inbox already classifies `kind: 'admission'` and labels its action `Open nodes`
(`operations/_components/inbox-item-row.tsx:26`) — a dead end. Deciding who joins
is the same job as every other approval, with the same actor, age and snooze model.
Target: `resolveAdmissionRequest` called from the inbox dialog, which carries node
context (candidates from `checkAdmission`, headroom, granted cpu/memory/services,
note). `/nodes` shows a count and one link. Delete `/nodes/join-requests` before it
is written; cross-ref slice 27.

**Confirmations.** Keep `node-lifecycle-guard.ts` (manager arithmetic, typed name,
refuse removal while tasks run). Two changes: the drain dialog names **where** tasks
can go, not only how many move (§4.5); `pause` gets its own consequence sentence
(existing tasks stay, new ones stop) instead of borrowing Drained's.

## 4. New features & actions

| # | Capability | Value | Surface | Data / API | Effort | Depends on |
|---|---|---|---|---|---|---|
| 1 | Allocation editor (mode, cpu, memory, max services, enabled) | Without an allocation the scheduler places nothing; the tab can only edit the ceiling (`node-capacity-tab.tsx:45-194`) | `capacity`, prefilled from the node; shrink refused below reserved | `upsertAllocation` / `deleteAllocation` hooks exist unused (`domains/fleet/hooks.ts:119-135`) | S | — |
| 2 | Live vs reserved per node | Answers "is this machine busy", not "is it priced" | capacity bar tick; `now / reserved / ceiling` line | `summary.metrics` (`cpuUsage`, `memoryUsage`, `streams`, `queueDepth`, `reportedAt`) — returned, never rendered | S | — |
| 3 | Admission review in the inbox | Closes the dead end; one approval with placement and note | `/operations?type=admission` dialog | `listAdmissionRequests`, `resolveAdmissionRequest`, `checkAdmission` exist | M | slice 27 |
| 4 | Structured labels + label filter | Route workloads by `zone`/`gpu` without SSH; the textarea is a parser, not an editor | `settings` chips; list filter select | `updateNode` PATCH already merges `labels` | S | — |
| 5 | Drain-target preview | Stops draining into a node that cannot hold the tasks | drain dialog body | `useClusterTasks({nodeId})` + `capacityForecast` | S | 1 |
| 6 | Hardware from the engine | Answer "can this node run X" before scheduling | overview hardware row, `no data` if absent | `clusterNodeSchema.capacity` (`cluster.schema.ts:39-44`) — returned, ignored | S | — |
| 7 | Platform role + ingress controls | The reserved-label copy says "use the role and ingress controls" (`node-config-tab.tsx:33`); they do not exist | `settings`, two selects, one save | `updateNode` accepts both (`cluster/index.ts:215-236`); UI sends labels only | S | — |
| 8 | Quorum line on the fleet header | The fact every lifecycle action depends on, today only inside a dialog | header metadata | `clusterSnapshot.managerCount` + `node-lifecycle-guard.ts` | S | — |

Skipped on purpose: per-node charts (no history), agent restart / inventory refresh
(no contract), bulk join (tokens are process-local and hold the swarm credential),
per-node Docker (the engine only answers for the local node).

## 5. Implementation plan

1. **Status, one module.** `_utils/node-status.ts`: `state` × `scheduling`, `isLocal`,
   `reason`, 5 min / 24 h. Delete the two old modules, fold the two badges into one
   `NodeStatusCell`, switch five call sites in one commit, add a fixture test that
   list, header and command center agree for the same clock.
2. **List.** Five columns, `revoked` chip in the node cell, URL filters, risk sort,
   capacity bar with the live tick, quorum line, one-line footer.
3. **Tabs.** Enum → four; `NodeDeploymentsTab` becomes a section of `NodeFleetTab`;
   `NodeConfigTab` → `NodeSettingsTab`; allocation table leaves Overview; header
   collapses to one action + `⋯`.
4. **Capacity.** Prefilled editor, `isEnabled` untouched unless toggled, shrink
   refusal with the over-limit count, live tick.
5. **Admissions.** Inbox dialog; `/nodes` band becomes count + link; drop the
   `Open nodes` label; no new nodes route.
6. **Join flow, labels, deletions.** Two-step dialog (command + token, then stages);
   chips editor with reserved keys read-only and the new role/ingress selects;
   then the §3 deletions, one commit per file group.

## 6. Acceptance criteria

1. `/nodes` renders at most five columns and no "Open" or "Registry" column; the
   row is a keyboard-reachable link with a visible focus ring.
2. One fixture node prints one state word and one tone on the list, its header and
   the command center for the same clock — including `paused`, which never reads
   `drained`.
3. A node with `metrics.cpuUsage = 0.8` shows the tick at 80 % with reserved and
   ceiling unchanged; `metrics: null` shows no tick and no "0 %".
4. The workspace has exactly four tabs; `?tab=fleet` lands on Overview,
   `?tab=configuration` on Settings, each in one history entry.
5. Saving an allocation starts from stored values; an untouched `isEnabled` does
   not re-enable a disabled allocation; a ceiling below reserved is refused with
   the count of allocations over it.
6. Drain names the moving task count **and** at least one target with headroom;
   last-manager and last-node-removal are refused with the arithmetic.
7. A pending admission is actionable from `/operations?type=admission` and nowhere
   else; `/nodes` shows a count and a link; no `/nodes/join-requests` exists.
8. Zero nodes shows the join action and "one machine to start"; one node shows the
   first-run band, not a one-row table with a caveat banner.
9. Labels save as a PATCH (untouched absent, removed `null`); reserved keys render
   read-only beside working role and ingress controls on the same tab.
10. Nothing in the slice imports the deleted presence/engine modules, and
    `bun lint` plus `bun check --no-script` pass for `@deployer/web`.

## Cross-slice notes

- Slice 14 owns `?tab=membership`; this slice reserves the slot and the
  `clusterSnapshot` read, nothing inside it.
- Slice 27 owns the admissions dialog; Nodes supplies capacity context and must not
  grow a second queue.
- Slice 15 keeps reachability and the per-node link out; Nodes renders no matrix.
- Slice 30 shares the definition of "one machine is running" with the first-run band.
