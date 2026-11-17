# 33 — Nodes redesign

## Verdict

Nodes is the fleet's inventory: which machines are mine, is this one healthy, what fits on it. Only the first has a page.

The list itself is right — the three-truth model Presence / Engine / Registry (`nodes/_components/nodes-table.tsx:95-99`) is the spine, and it says in the header that "registered" is not health. Everything around it is missing or false: capacity and admissions live on a second page with no nav entry (`04/N-04`), Diagnostics is a third orphan, the fleet map invents coordinates (`04/N-01`) and paints dead nodes healthy (`04/N-02`), presence is computed three ways (`04/N-06`, `03/CC-02`), one node has five identity formats (`04/N-15`), and the lifecycle the API already ships — drain, activate, pause, promote, demote, remove — has no control in the app (`04/N-05`).

Target: **one fleet page, one node workspace**. Capacity is a property of a node, not a section. Admissions is a queue of machines, not a capacity report. Topology is not a node fact at all.

## Target design

The area's job: let an operator answer "is this machine mine, alive, and does anything fit on it" in one screen, and act on it from the same row.

```
Nodes                                             [Join a node]  [Refresh]
Every machine in the mesh · 3 live / 5 registered · as of 14:02

┌ Needs you ───────────────────────────────────────────────────────────────┐
│ 2 join requests · tok-01 drained 4 h · old-03 down 2 h                   │
│ Review join requests →                                                   │
└──────────────────────────────────────────────────────────────────────────┘

[All 5] [Live 3] [Stale 1] [Down 1] [Drained 1]     Labels ▾   Sort: risk ▾

┌────────────────────────────┬──────────────┬─────────┬────────────┬───────┐
│ Node                       │ Status       │ Engine  │ Capacity   │ Seen  │
├────────────────────────────┼──────────────┼─────────┼────────────┼───────┤
│ node-01   a1b2c3d4  copy   │ ● This node  │ active  │ ▓▓▓░ 68 %  │ now   │
│ fra-02    e5f6a7b8  copy   │ ● Live       │ active  │ ▓▓░░ 41 %  │ 12 s  │
│ tok-01    c9d0e1f2  copy   │ ● Live       │ drained │ ▓░░░ 12 %  │ 3 min │
│ old-03    3a4b5c6d  copy   │ ○ Stale      │ unknown │ —          │ 2 h   │
└────────────────────────────┴──────────────┴─────────┴────────────┴───────┘

Fleet ceiling 18 vCPU / 64 GiB · reserved 9 vCPU / 22 GiB · 2 nodes with no
allocation.                                            Learn how joins work →
```

```
← All nodes
node-01   ● Live · active            [Drain]  [⋯]
a1b2c3d4 copy · swarm 9f8e7d6c copy · fra-02.local · role=worker zone=eu

[Overview] [Capacity] [Workloads] [Settings]

Overview
  Capacity ceiling   8 vCPU / 16 GiB      Reserved  4 vCPU / 6 GiB
  Placement          manager · ingress off · labels role=worker, zone=eu
  Reachability       3 replicas · mesh links → Network › Mesh
  Hardware           8 vCPU · 16 GiB · engine 27.3 · OS not reported
  Presence, 24 h     ▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁  no gaps

  [Re-run inventory]   [Restart node agent…]
```

Mobile: the table becomes a card list (name, one status badge, capacity bar, `Open`); filters scroll horizontally; the detail keeps the four tabs but header actions move into a bottom sheet. Allocation editing is `md:` and up only, read-only on touch — capacity is a nine-field form and a wrong number starves services.

**Where things live**

| Question | Owner | Everything else |
|---|---|---|
| Is this machine alive, draining or paused? | `node-status.ts`, one enum | table badge, detail header, MeshPulse, command center read it |
| What is this node's name? | `node-identity.ts`, 8-char id | every surface links to `/nodes/[platformUuid]` |
| What may run on this node? | `[nodeId]?tab=capacity` (editor) | list `Capacity` column is read-only |
| Who is allowed into the fleet? | `/nodes/join-requests` | list band is a count + link |
| What does the engine report? | `[nodeId]?tab=workloads` | Cluster inventory (slice 34) keeps the fleet-wide grid |
| How do nodes reach each other? | Network › Mesh (slice 35) | Nodes links out, owns nothing |

Consequence: **Capacity & admissions is not a page.** Its three jobs split: ceilings and allocations into each node's `capacity` tab; the join queue into its own route; the fleet roll-up into the list's `Capacity` column plus one footer line.

**Page inventory**

| Current | Target | Action |
|---|---|---|
| `/dashboard/nodes` | `/dashboard/nodes` | keep, rebuild body (no StatStrip, no map) |
| `/dashboard/nodes/capacity` | — | **delete route**; editor → `[nodeId]?tab=capacity`, queue → `/nodes/join-requests` |
| `/dashboard/nodes/diagnostics` | — | **delete route**; token card → Join dialog, routing cards → `/cluster?tab=advanced` |
| — | `/dashboard/nodes/join-requests?status=` | new (queue, URL filter) |
| `/dashboard/nodes/[nodeId]?tab=overview` | same | keep |
| `…?tab=deployments` | `…?tab=workloads` | **merge** with `fleet` |
| `…?tab=fleet` | `…?tab=workloads` | merged: services + tasks + deployments on one page |
| `…?tab=configuration` | `…?tab=settings` | rename, gains labels; local-config card stays |
| — | `…?tab=capacity` | new: ceiling, allocation editor, headroom |

Tabs stay in `?tab=` with the existing validated enum (`[nodeId]/_models/node-tab.ts:10-30`); the enum gains `capacity`, `settings` replaces `configuration`, `deployments`+`fleet` collapse to `workloads`. A stale `?tab=fleet` link falls back to Overview exactly as today.

**One status model**

`nodeStatus(input)` replaces `node-presence.ts`, `node-engine-state.ts` and `mesh-pulse-model.ts`'s health half. Inputs are evidence, never the registry's `healthy` flag (`fleetServerSummarySchema.healthy` only restates `status`).

| Precedence | Condition | `state` | Copy |
|---|---|---|---|
| 1 | registry `status === 'revoked'` | `down` | "Removed from the fleet; it only exists as a row." |
| 2 | engine `state === 'down'` | `down` | "The engine reports this node down." |
| 3 | mesh member, or `lastSeenAt ≤ 5 min` | `live` | "Reporting." |
| 4 | `lastSeenAt ≤ 24 h` | `stale` | "No heartbeat for N min; probably restarting or partitioned." |
| 5 | `lastSeenAt` older than 24 h | `down` | "Silent for N h." |
| 6 | no `lastSeenAt` at all | `unknown` | "No heartbeat recorded yet." |

`scheduling` is a second axis from the engine's `availability`: `active | drained | paused | unknown` (`node-engine-state.ts:20-25` currently collapses `pause` into `drained`, which is why a paused node reads healthy — `04/N-07`). Labels are defined once (`live`, `stale`, `down`, `unknown`; `Drained`, `Paused` shown as a scheduling chip with the control that leaves it). `unknown` is a real state with a control: "Re-run inventory". `isLocal` is a flag rendered as "This node", never a status value.

**One identity model**

`nodeIdentity(node)` → `name = displayName?.trim() || hostname?.trim() || shortId(8)`, `shortId = nodeId.slice(0, 8)`, `fullId`, `copyLabel`. Canonical route param is the **platform UUID**; `/nodes/<swarmId>` resolves once and `router.replace`s to the UUID, so no query is ever keyed on a route param (`04/N-03`). Engine calls still take the swarm id, resolved from the registry row. "Machine" and "node" stop alternating (`node-overview-tab.tsx:125`, `MeshPulse.tsx:199`): the product word is **node**.

**Component inventory**

| Keep / rework | Extract | Delete |
|---|---|---|
| `NodesTable` (columns: drop Registry, add Capacity) | `components/dashboard/node-status.ts` (replaces `node-presence.ts`, `node-engine-state.ts`, `mesh-pulse-model` health) | `fleet-topology-panel.tsx`, `fleet-latency-map.tsx` |
| `PresenceBadge` + `EngineBadge` → one `NodeStatusBadge` | `node-identity.ts` (`name`, `shortId`, `fullId`, `copy`) | `diagnostics/_components/{nodes,replicas,ownership-lookup,decisions}-card.tsx` after relocation |
| `NodesNav` → 2 items (Fleet, Join requests), mounted in `nodes/layout.tsx:12-14` | `lib/format/capacity.ts` (one `formatMemory`/`formatCpu`) | local `formatMemory` copies: `node-overview-tab.tsx:57-60`, `capacity-format.ts:21-24` |
| `ConfirmDialog`, `node-change-guard.ts` (extend `NodeChange`) | `AdmissionDecisionDialog` (per-request note/placement) | `NodeCapacityCards`/`StatStrip` usage as page chrome |

## Destructive actions

| Delete | Evidence | Why | Risk / prerequisite |
|---|---|---|---|
| `fleet-topology-panel.tsx`, `fleet-latency-map.tsx`, `nodes-view.tsx:263-272` | `04/N-01`, `04/N-02`; coords hashed around Paris at `:20-38`, `lifecycleState: 'healthy'` at `:86-87` | Geography that no data supports, and markers that contradict the table beside them | None; nothing else imports `FleetLatencyMap` |
| `/nodes/capacity` route (`page.tsx`, `capacity-view.tsx`, `route.info.ts`, `layout.tsx`) | `04/N-04`, `04/N-13` | Duplicate owner of ceiling + allocation; no nav entry; hydration skeleton flash | `capacity` tab must land first; redirect `/nodes/capacity` → `/nodes` |
| `/nodes/diagnostics` route (`page.tsx`, `diagnostics-view.tsx`, `route.info.ts`, `layout.tsx`) | `04` open question 4; in-memory history `diagnostics-view.tsx:46`; 13-char id `:121` | Engineering scratchpad presented as an operator page; duplicates identity | `JoinTokenCard` must move to the Join dialog first; routing cards to `/cluster?tab=advanced` |
| `node-presence.ts`, `node-engine-state.ts` | `04/N-06`, `04/N-07`, `03/CC-02` | Three calculators, two thresholds (5 min / 10 min / 24 h), two vocabularies | `node-status.ts` + tests must exist; switch all 5 call sites in one commit |
| `NodePresence` `'this-node'` as a state | `node-presence.ts:42` | It is a flag, not a health state; it currently preempts `offline` | Becomes `isLocal: boolean` |
| `StatStrip` on Nodes list and node overview | `nodes-view.tsx:142-183`, `node-overview-tab.tsx:76-99`; `apps/web/AGENTS.md` top-cards rule | Four counts that repeat the filter chips and the row badges | Counts move into the page description line and filter chips |
| `NodeCapacityCards` edit-in-place | `node-capacity-cards.tsx:84-90` | A second allocation editor with different validation | After `capacity` tab ships |
| `04/N-05` banner sentence "Removing them needs an API that does not exist yet" | `nodes-view.tsx:199-201` | False: `removeNode`/`drainNode` exist (`packages/contracts/fleet/modules/cluster/index.ts:238-301`) | Ships with the lifecycle actions |

**Lifecycle confirmations**

Every state change names the machine, the arithmetic and the way back; none uses a generic "are you sure".

- **Drain** — `confirm-node-change-dialog` extended with `kind: 'drain'`: "N tasks on node-01 move to other nodes. tok-01 has 12 % allocation free, fra-02 has 41 %. Services with a placement constraint on this node will stop until it is activated." Confirm label `Drain node`.
- **Remove** (`removeNode`) and **revoke registration** — typed confirmation: type the node name; copy states that the row stays in the registry until removed, and removal is not reversible without rejoining. Blocked when it is the last ingress or would break quorum, reusing `confirmationFor` (`cluster/_utils/node-change-guard.ts:37-80`).
- **Promote / demote** — existing quorum arithmetic, reused verbatim; move the entry point from the Cluster table only if Cluster agrees (slice 34).
- **Allocation shrink** — not destructive but silently starving: saving below current reserved shows "reserved 6 GiB, new ceiling 4 GiB — 2 services exceed this" and keeps `isEnabled` as it was (`04/N-09`, `allocations-section.tsx:55-76`).
- **Approve join request** — a dialog, not a button: placement, note, granted CPU/memory, and the fact it is an allocation grant (`04/N-10`, `admissions-panel.tsx:55-79`).

## New features & actions

| # | Capability | Value | Surface | Data / API | Effort | Depends on |
|---|---|---|---|---|---|---|
| 1 | Drain / activate / pause workflow with consequence preview | Maintenance without guessing which services move | Node header + row menu; Cluster reuses it | Contracts exist: `drainNode`, `activateNode`, `pauseNode` (`cluster/index.ts:238-301`); needs web hooks (only `updateNode` is wired, `src/domains/cluster/endpoints.ts:9-40`) | S | `node-status.ts` |
| 2 | Node capacity forecast ("what still fits") | Stop over-allocating until placement fails | `capacity` tab + list Capacity column | Static: ceiling − reserved, largest existing service footprint; live: needs `GET /nodes/{id}/metrics?range=` (only a snapshot exists, `fleetServerSummarySchema.metrics`) | M | allocation editor |
| 3 | Node labels (placement constraints) | Route workloads (`zone=eu`, `gpu=true`) without shelling into Swarm | `settings` tab; chips in Overview; filter in list | `clusterNodeSchema.labels` is read-only and `clusterUpdateNodeContract` sends only `platformRole`+`ingress` (`cluster/index.ts:215-236`) — extend the input, PATCH semantics | M | — |
| 4 | Join node + token manager | One way to add a machine, tokens listed and revocable | `/nodes` header action, dialog; `/nodes/join-requests` | `mesh.issueJoinToken` exists; needs `listJoinTokens` / `revokeJoinToken` — until then: single token, shown once, no "manage" claim | M | admissions route |
| 5 | Hardware inventory | Answer "can this node run X" without SSH | `overview` `Hardware` row; `Shell` action | Engine: `nodeResources` returns images/networks/volumes only (`contracts/entities/.../inspect.schema.ts:142-151`); vCPU exists as `capacity.nanoCpus`, RAM as `memoryBytes` — OS/kernel/engine version needs a new engine read | S (partial) / M (full) | — |
| 6 | Reconnect / node-agent controls | Recover a stale node without redeploying it | `overview` footer actions, disabled with reason until the API exists | No contract: needs `POST /nodes/{id}/inventory/refresh`, `POST /nodes/{id}/agent/restart` | M | `node-status.ts` |
| 7 | Assembly of the join queue | Approve once, with placement and note, no cross-request leakage | `/nodes/join-requests` | Exists: `listAdmissionRequests`, `resolveAdmissionRequest` | S | route |
| 8 | Bulk join (script + N tokens) | Boot a rack without clicking N times | Join dialog step 2 | Tokens carry the swarm credential (`join-token-card.tsx:36-42`) — needs scoped, short-TTL tokens first | L | #4 |

Deferred on purpose: no node dashboard, no per-node charts, no map with real positions. If a topology is ever required, it belongs to Cluster (slice 34) and starts as a table with "position unknown".

## Implementation plan

**Phase 1 — one status, one name (no UI change).**
Add `components/dashboard/node-status.ts` (`NodeState = live | stale | down | unknown`, `NodeScheduling = active | drained | paused | unknown`, `reason`, `isLocal`, 5-minute `STALE_AFTER_MS`) and `node-identity.ts`. Rewrite consumers: `nodes-view.tsx:86-113`, `capacity-view.tsx:80-102`, `node-detail-view.tsx:119-168`, `MeshPulse.tsx:224-230`, `platform-verdict.ts:87-109`, `cluster-nodes-table.tsx:269-291`. Delete `node-presence.ts`, `node-engine-state.ts`, `mesh-pulse-model.ts`'s health half. Test: one fixture table asserting the same status from list, pulse and command center.

**Phase 2 — routes.**
Delete `nodes/capacity/**` and `nodes/diagnostics/**` including `route.info.ts`; add `nodes/join-requests/{page,route.info}.tsx` + `layout.tsx`; run `dr:build`. Redirects: `/nodes/capacity` → `/nodes`, `/nodes/diagnostics` → `/cluster?tab=advanced`. Mount `NodesNav` (2 items, badge on join requests) in `nodes/layout.tsx`. Move `JoinTokenCard` into the Join dialog and `OwnershipLookupCard`/`DecisionsCard` into the cluster advanced tab (or delete if slice 34 declines them).

**Phase 3 — node workspace.**
Tab enum → `overview | capacity | workloads | settings`. `workloads` = deployments list + services/tasks table from `useNodeResources`, one vocabulary ("task", "replica"), no duplication of Cluster's grid. `capacity` = ceiling editor (`useSetFleetServerCapacity`), allocation editor prefilled from the selected node, shrink warning, `isEnabled` untouched. `settings` = labels, local config, danger zone. Resolve the node first and key every child query off `item.nodeId`, not the route param (`04/N-03`).

**Phase 4 — actions.**
Add cluster hooks + row/header menu for drain, activate, pause, promote, demote, remove. Extend `NodeChange` with `drain | pause | remove`; typed-name confirm for remove; requery on success. No toast without a mutation and no "success" while any read is still pending.

**Phase 5 — deletions.**
Remove the map and its imports, `StatStrip` chrome, duplicate `formatMemory`/`formatCpu`, and the offline banner; add the Stale filter and split the banner copy (`04/N-08`). Add list filters to the URL with `useSafeQueryParamStatesFromZod` (`04/N-17`).

## Acceptance criteria

1. The same node shows the same status word and tone on `/nodes`, `/nodes/<id>`, the command center rail and `/cluster` for the same fixture and clock.
2. Nobody can reach a page that edits capacity without first choosing a node; `/nodes/capacity` returns a redirect, and no route imports the topology map.
3. Draining a node requires a confirmation that names the tasks expected to move; the node then reads `Live · drained` everywhere, and `Activate` is one click from the same header.
4. Editing an allocation starts from the node's existing values; a shrink below reserved capacity is refused with the count of services over the new ceiling.
5. A join request is approved only from a dialog that shows its own note and placement; closing the dialog clears them, and reopening a second request never inherits the first.
6. Every node name printed in the app is 8 characters of the platform id or the display name, and every route parameter is the platform UUID (`/nodes/<swarmId>` redirects once).

## Open questions

- Does Cluster (slice 34) keep the fleet-wide node grid, or does `/nodes` become the only inventory and Cluster keeps quorum only? Both proposals cannot own the same table.
- Is the replica-routing debugger (`decisions-card`) real operator value, or should it be deleted rather than relocated? It answers "which replica would answer this call", and nothing in the product asks that question.
- Do nodes need arbitrary labels for scheduling, or only `zone`/`role` which the mesh already knows? The answer sets whether #3 is a free-text editor or three selects.
- Is `paused` meaningfully different from `drained` for an operator? The engine distinguishes them; the product may not, and two near-identical states is how the current vocabulary rot started.
