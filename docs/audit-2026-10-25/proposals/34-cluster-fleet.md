# 34 — Cluster & fleet redesign

## Verdict

"Cluster" is not a place, it is a **view of the fleet**. The page exists as a separate
top-level route (`app/dashboard/cluster/route.info.ts`) and earns a rail entry
(`components/dashboard/navigation.ts:164-169`), yet almost nothing on it is cluster-only:

- The node inventory (`cluster/_components/cluster-nodes-table.tsx:164-341`) is a second
  table over the same `cluster.listNodes` rows that Nodes renders, with a different
  presence vocabulary (04/N-06, N-15).
- `MeshPulse` is mounted here (`cluster-view.tsx:68`) **and** on the command center
  (`dashboard-view.tsx:270`), so full node identity renders twice (03/CC-05, CC-09).
- Swarm tasks/services duplicate what Deployments and Services know about the same work
  (`cluster/_components/fleet-workloads-panel.tsx:41-62`), with no link back.
- The event feed replays the **same stream** as Docker → Activity
  (`swarm-event-feed-panel.tsx:65-77` vs `docker/activity/_hooks/use-activity-feed.ts:35`),
  minus the filters and the detail pane the activity page already has.
- The participation editor (`swarm-config-panel.tsx:45-257`) is a **this-node** setting
  parked on a fleet page; it is the same form the setup wizard renders
  (`packages/ui/src/components/setup/steps/cluster-step.tsx:88`).

What *is* cluster-only is control-plane health — and it is the one thing computed wrong:
the page's "Control plane" figure counts managers with no `state` filter and no denominator
(`cluster-view.tsx:104-113`), while `ClusterSummary`, which computes reachable/total,
majority, tolerated failures and renders `QUORUM LOST` (`_components/cluster-summary.tsx:27-32`),
is exported and imported nowhere (04/N-11). `suspect` also renders as `UNKNOWN` (04/N-12).

Target: **Nodes owns every node fact; Cluster becomes its third tab.** Overview keeps the
aggregate verdict only. Network › Mesh keeps WireGuard links. The cluster tab answers one
question — *can this cluster still make decisions, and where is my work running?* — then
offers the two repairs: promote a manager, drain a node.

## Target design

**Job:** one screen that states control-plane writability, the elected master, per-node
Swarm availability and the placement of every workload, with the destructive actions one
row away.

```
 Nodes  [ Fleet ] [ Capacity ] [ Cluster ] [ Diagnostics ]        Freshness · 12s
──────────────────────────────────────────────────────────────────────────────
 CONTROL PLANE                                     ● Quorum held
 3 / 3 managers reachable · majority 2 · tolerates 1 failure
 Master node-a1b2c3d4 · term 42 · elected 2 h ago        [Promote a worker ▾]
 ─────────────────────────────────────────────────────────────────────────────
 FLEET WORKLOADS                [search] [mode: all | global | replicated]
 Service        Mode    Tasks    Placement          Image            State
 traefik        global  4/4 ✓    ● ● ● ●  4 nodes   traefik:3.1      healthy
 api            repl×3 2/3 ▲    ● ● ○  2 nodes     api:1f9c         pending
   └ detail: 3 tasks · node, slot, desired→state, age, error(+explain)
 ─────────────────────────────────────────────────────────────────────────────
 NODES                                                      [availability ▾]
 Node            Swarm    Master  Availability  Ingress  Tasks  ⋯
 node-a1b2c3d4   manager  ●       active        on       12     ⋯
 node-d4e5f6a7   worker   —       drain (2)     off      0      ⋯
 ─────────────────────────────────────────────────────────────────────────────
 Last swarm event: service.update api 0/1 — port 8080 in use · View all →
```

Mobile: the band stacks to two lines (state sentence + master), workloads collapse to
service cards with the placement chips inline, the inventory becomes name + availability
+ `⋯` (no 7-column scroll). No drain wizard below `md`; it is a read + promote surface.

**Page inventory**

| Current | Target | Action |
|---|---|---|
| `/dashboard/cluster` | `/dashboard/nodes/cluster` | **Move**; old route 308-redirects; drop the rail entry |
| `/dashboard/nodes` | same, with `NodesNav` rendered | Keep (mount the orphan `nodes/_components/nodes-nav.tsx:38`) |
| `/dashboard/nodes/capacity`, `/diagnostics` | same | Keep; become visible tabs (04/N-04) |
| `/dashboard/nodes/[nodeId]?tab=` | same, plus a link to the cluster tab | Keep |
| rail "Cluster" `navigation.ts:164-169` | deleted | One "Nodes" entry, four tabs |
| participation editor (cluster page) | `/dashboard/settings/node` § Swarm | **Move** |
| swarm event feed (cluster page) | `/dashboard/docker/activity?kind=swarm` | **Delete panel**, deep link |
| `MeshPulse` on the command center | `/dashboard/nodes` | **Delete mount** (cross-slice: 32) |
| `MeshPulse` on the cluster page | Nodes fleet tab only | **Delete mount** |

`/dashboard/nodes/cluster` is a static segment, so Next resolves it before `[nodeId]`;
node ids are UUIDs, so no id can collide. It is a route, not a `useState` tab (guardrail 6).

**Component inventory**

- Reuse: `MeshPulse` (fleet tab only), `node-change-guard.ts`, `ConfirmNodeChangeDialog`,
  `StatusBadge`, `Hint`, `CopyId`, `FleetWorkloadsPanel` (rewritten, not duplicated).
- Extract: `app/dashboard/cluster/_utils/cluster-health.ts` — `deriveClusterHealth(nodes,
  master)` returning `{ state, managers, reachable, majority, tolerated, writable, sentence }`,
  lifted from `cluster-summary.tsx:27-32` + `node-change-guard.ts:16-23`.
- Extract: `NodeInventoryTable` with column presets `fleet` (presence, engine, registry)
  and `control` (swarm role, master, availability, ingress, platform role). One row model,
  one identity helper, one presence module.
- New: `QuorumBand`, `PlacementCell` (service → node chips), `NodeDrainDialog`,
  `explainTaskError()`.
- Delete: `cluster-summary.tsx`, `cluster-nodes-table.tsx`, `swarm-event-feed-panel.tsx`,
  the cluster mount of `swarm-config-panel.tsx`, `formatMemory` (bytes) at
  `cluster-nodes-table.tsx:58-64`, the second `StatStrip` at
  `fleet-workloads-panel.tsx:137-166`.

**Fact ownership (one owner, one row)**

| Fact | Owner | Read-only consumers |
|---|---|---|
| Presence / health | `mesh-pulse-model.ts:31-76` (`deriveNodeHealth`) | Nodes table, MeshPulse, cluster table |
| Node identity | one `nodeIdentity()` helper (04/N-15) | every surface |
| Swarm role, master flag, availability | `cluster.listNodes` row | node workspace, overview engine column |
| Quorum / majority / writability | `cluster-health.ts` | band, `node-change-guard`, overview verdict |
| Master + term | `cluster.getMaster` | band only |
| Services / tasks | `cluster.listServices` / `listTasks` | services page (links), deployments (links) |
| Engine events | `docker.runtime.activity` | cluster tab shows one line + link |
| This-node participation | `settings/node` | setup wizard (same shared form) |
| Mesh addresses / links | `network/mesh` | node workspace network tab |

## Destructive actions

| Delete | Evidence | Why | Risk / prerequisite |
|---|---|---|---|
| Top-level Cluster route + rail entry | `navigation.ts:164-169`, `cluster/route.info.ts` | Two inventories over one fact; rail has no room for the tabs that actually exist (04/N-04) | Redirect must be permanent (308); breadcrumbs `cluster` key (`breadcrumbs-model.ts:43`) becomes `Nodes › Cluster` |
| `cluster-nodes-table.tsx` | `:164-341` | 7-column duplicate of the Nodes table with a third presence model; role/ingress edits also exist on the node workspace | `NodeInventoryTable` must land first; port the quorum confirmation, not the table |
| `swarm-event-feed-panel.tsx` | `:65-77`, `:198-290` | Same stream as Activity (`use-activity-feed.ts:35`), no detail, no paging, filter is `useState` (04/N-17) | `docker/activity?kind=swarm` already filters (`activity-filters.ts:13-27`) and resolves task errors (`activity-fields.ts`); add an error badge to the link before deleting |
| `swarm-config-panel.tsx` mount | `:45-257` | This-node setting on a fleet page; 200-line form competing with the inventory | Needs a Settings → Node section; the shared form must take a `compact` layout |
| `cluster-summary.tsx` | `:18-111` | Orphan that is the *correct* implementation; keeping it as a second quorum calculator guarantees drift | Extract the arithmetic into `cluster-health.ts` in the same change |
| `MeshPulse` on cluster + overview | `cluster-view.tsx:68`, `dashboard-view.tsx:270` | Renders every node in two places; at 30 nodes it is 1300 px on the overview (03/CC-09) | Cross-slice: 32 must replace it with a one-line "N nodes · open fleet" link |
| Second `StatStrip` in workloads | `fleet-workloads-panel.tsx:137-166` | Fourth count strip of the same fleet on one page (04 systemic #4) | Move services/tasks counts into the workloads card header |
| `formatMemory` (bytes) | `cluster-nodes-table.tsx:58-64` | Fourth memory formatter; `GiB` vs `GB` vs decimal `GB` elsewhere (04/N-16) | Add `formatBytes` to the shared formatter module; do not reuse `capacity-format.ts:21-29` (takes MB) |

## New features & actions

| # | Feature | Value | Surface | Data / API | Effort | Depends on |
|---|---|---|---|---|---|---|
| 1 | **Quorum health band** | Losing the manager majority is currently invisible; band says "2/3, 1 down → 0 failures tolerated, cluster read-only" | Cluster tab header | Existing `listNodes` + `getMaster`; `deriveClusterHealth` | S | `suspect` in `STATUS_META` (`status.tsx:156-205`, 04/N-12) |
| 2 | **Node drain wizard** | Drain is a real API (`cluster/index.ts:524`) never wired (`domains/cluster/endpoints.ts:9-40`); operator evacuates by guesswork | Row `⋯` on cluster inventory + node workspace | `drainNode`/`activateNode`; preview from `tasks.list?nodeId`; poll task states | M | Wire 5 lifecycle mutations in `endpoints.ts`/`hooks.ts` (04/N-05) |
| 3 | **Guided promote / demote** | Managers are chosen by hand; the guard only covers demotion (`node-change-guard.ts:40-98`) | CTA in the quorum band | `promoteNode`/`demoteNode`; reuse `quorumInfo` +1 arithmetic | S | #1 |
| 4 | **Service placement view** | "2/3 running" never says *which* node is missing or why; task rows are a flat table keyed by UUID | Expand a service row; chips per node | `listTasks({serviceId})` grouped by `nodeId`; join `capacity` labels | M | `NodeInventoryTable` identity helper |
| 5 | **Task timeline** | A crash-loop is a sequence; the feed shows state, not transitions. Engine emits no task events (`swarm-event-feed-panel.tsx:41-47`), so this needs persistence | Service detail drawer | New `cluster.taskHistory` (observable, per service, last 24 h). Until it lands: render `desiredState → state · updatedAt` labelled "last transition" | L | API change named; #4 |
| 6 | **Rebalance service** | A node with free capacity and a service pinned to one node is the common post-drain complaint; `rebalanceService` does not exist in the contract | Service row action | New `cluster.rebalanceService` (force update, replicated only). Until it lands: absent, with `Hint` "not available for global services" | S | #2, contract change |
| 7 | **Task failure explainer** | Raw engine strings ("network sandbox join failed …", "no suitable node") are already on task rows but unparsed | Task rows + Activity rows | Pure `explainTaskError(error)` → cause + next action; no API | S | none |

Global services cannot be rebalanced (#6); the action is hidden, not disabled.

## Implementation plan

**Phase 0 — facts (no visual change).**
`components/dashboard/node-status.ts` (or `mesh-pulse-model`) gains `drain`/`pause` as
first-class evidence (04/N-07); `status.tsx` gains `suspect` (04/N-12); extract
`cluster-health.ts` from `cluster-summary.tsx` + `node-change-guard.ts` and point the guard
at it. Acceptance: one presence function, one quorum function, tests for 1/2/3/5 managers.

**Phase 1 — route merge.** Move `cluster/` under `nodes/cluster/`, add `route.info.ts`,
update `navigation.ts`, mount `NodesNav` in `nodes/layout.tsx:12-14`, 308 from
`/dashboard/cluster`. Move `swarm-config-panel.tsx` to `settings/node` and delete its page
mount. Acceptance: rail has 3 platform entries; all four node tabs are reachable and the
old URL redirects.

**Phase 2 — inventory merge + band.** Build `NodeInventoryTable` with the two presets;
delete `cluster-nodes-table.tsx`; replace `cluster-view.tsx:71-114` with `QuorumBand`; wire
drain/activate/pause/promote/demote/remove in `endpoints.ts`, `hooks.ts`, `invalidations.ts`.
Acceptance: the cluster tab renders no table the Nodes tab also renders; every destructive
row action confirms with arithmetic.

**Phase 3 — workloads.** Rewrite `fleet-workloads-panel.tsx` as one services table with an
expandable task row (placement chips, error explainer), `?service=` in the URL, drop the
second strip. Add the one-line latest event + `?kind=swarm` link, delete the feed panel.
Acceptance: service → tasks is one row expansion, not a second table; the link lands on a
filtered Activity page.

**Phase 4 — PPR + cleanup.** Replace `ClusterSkeleton` (`cluster-view.tsx:26-42`, one 384 px
block) with band + two-card frame matching the real page; delete unreferenced
`useNodeResources` (`domains/cluster/hooks.ts:264`) unless #4 consumes it. Acceptance: no
layout shift on the cluster tab; `grep -r "slice(0,8)\|slice(0,12)" app components` returns
the identity helper only.

## Acceptance criteria

1. `/dashboard/cluster` returns 308 to `/dashboard/nodes/cluster`; the rail has no Cluster
   entry; `NodesNav` is visible on Fleet, Capacity, Cluster and Diagnostics.
2. With 3 managers and 1 down the band reads "2/3 reachable · majority 2 · 0 failures
   tolerated · changes blocked" — not "3" (04/N-11), and `suspect` renders amber, not
   `UNKNOWN` (04/N-12).
3. No page renders the same node row twice; every node list column draws presence from
   `deriveNodeHealth` and identity from one helper (04/N-06, N-15).
4. The cluster tab contains no event table; its "View all swarm events" link opens
   `/dashboard/docker/activity?kind=swarm` with the swarm filter already applied.
5. The swarm participation form is reachable only from Settings → Node (and the setup
   wizard); the cluster tab exposes no form.
6. At 375 px the node inventory is a card list (name, availability, `⋯`) with no horizontal
   scroll, and the drain wizard is not offered.

## Open questions

- Does drain belong to platform admins only, like role changes (`useIsPlatformAdmin`), or to
  whoever owns the node? The contract does not distinguish.
- Participation editor: Settings → Node, or the node workspace's Configuration tab (where
  "this node" already lives for account/mesh settings)? Both remove it from the fleet.
- Task history retention (#5): 24 h per service is enough for a crash loop, but the engine
  has no task events — confirm the API can afford sampling task state every 5 s.
- Should the quorum band appear on the command center as one verdict item ("control plane
  writable")? That crosses slices 32/34; today the overview ignores quorum entirely.
