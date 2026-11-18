# 04 — Nodes list, three tabs, node detail: element audit

Baseline: `apps/web/src/app/dashboard/nodes/**` on `ui-wave-2`. Wave 3 settled the
shape (13 §2, 14 §2, 37 §2); this slice counts and judges every element that renders.

## 1. Scope & method

Enumerated: 2 route files, 3 declared fleet tabs (**0 rendered**), 5 node tabs,
1 table × 8 columns, 1 row menu × 6 actions, 1 dialog × 6 copy variants, 4 filter
chips, 4 join stages + 4 dialog states, 3 capacity figures + 2 ceiling inputs, 5
`StatStrip` numbers, 3 tables in the node workspace, 2 empty states, 2 error
states. Files read: `nodes-view.tsx`, `nodes-table.tsx`, `add-node-dialog.tsx`,
`join-tokens-list.tsx`, `node-actions-menu.tsx`, `node-lifecycle-dialog.tsx`, both
badges, `nodes-nav*.tsx`, `node-detail-view.tsx` + its five tab components,
`_utils/*`, `_models/node-tab.ts`, both `route.info.ts`, `WithLegacyRedirects.ts`,
`fleet.service.ts`, `fleet.repository.ts`, `swarm-fleet.ts`.

Counted negatives: **zero** query-param reads in the fleet view
(`grep useSearchParams|nuqs nodes-view.tsx` → 0), **zero** `Tabs` components, and
**zero** call sites for `useUpsertFleetAllocation`/`useDeleteFleetAllocation`
(`hooks.ts:119-135`). `useClusterMaster` and `useSwarmConfig` exist
(`cluster/hooks.ts:128,260`) with no UI consumer.

## 2. Current state, element by element

### 2.1 Fleet table columns (`nodes-table.tsx:108-224`)

| # | Column | Data source | Action | State coverage | Verdict |
|---|---|---|---|---|---|
| 1 | Node | `displayName`/`nodeId.slice(0,8)` + `CopyButton` | link to detail | fallback to id; copy | keep; make the whole row the link |
| 2 | Presence | `nodePresence` (mesh live ids, `lastSeenAt`, 5 min/24 h) | none | 4 values + tooltip | keep, one of four state words on one machine |
| 3 | Engine | `nodeEngineState` from Swarm inventory | none | active/drained/down/unknown/`Unavailable` | **fold** into one `NodeStatusCell` |
| 4 | Capacity | `allocationSummary` ÷ `maxCpu/Memory` | none | `no ceiling` text, else 2 lines | keep, but no bar, no live tick, no unit column |
| 5 | Registry | `node.status` | none | `active`→"registered"; else raw badge | **delete** (37 §3 bans the third vocabulary) |
| 6 | Last seen | `lastSeenAt` → `Age`; `this-node`→"now" | none | null→`RelativeTime` empty | keep |
| 7 | Open | same link as column 1 | duplicate link | — | **delete** (13 §2) |
| 8 | Actions | `row.lifecycle` | `NodeActionsMenu` | `not in Swarm` text when null | **move** to the node header / manager roster |

### 2.2 Row actions and their dialog (`node-actions-menu.tsx`, `node-lifecycle-dialog.tsx`)

| Action | Menu condition | Dialog copy | Guard | Verdict |
|---|---|---|---|---|
| Drain | `availability==='active'` | "current tasks are rescheduled", task count, manager arithmetic (`node-lifecycle-guard.ts:114-120`) | none | keep; must name a destination (13 §3) |
| Pause scheduling | `active` | "existing tasks stay; new tasks are not scheduled" (`:121-127`) | none | keep; distinct sentence exists — the *badge* still says Drained |
| Activate | not `active` | "accepts new tasks again" | none | keep |
| Promote | `swarmRole!=='manager'` | "joins the Raft quorum" | none | keep |
| Demote | manager | "stops taking part in the control plane" | `after<1` blocks | keep |
| Remove | always | drains, demotes, removes | `after<1` or `moving>0`, typed name | keep; needs destination + progress |

The copy is right here and wrong everywhere else: `nodeEngineState` collapses
`pause` into `drained` (`_utils/node-engine-state.ts:21-23`), so after a pause the
Engine cell reads **Drained** and the menu offers **Activate**.

### 2.3 Controls around the table (`nodes-view.tsx`)

| Element | Source | Action | State | Verdict |
|---|---|---|---|---|
| Header + `ScopeLabel` + `Freshness` + reconnect banner | static / `dataUpdatedAt` / SSE | — | — | keep; description promises "deployments, network identity and configuration" |
| `Add node` | `useCreateMeshJoinToken` | opens dialog | `disabled` when not admin, reason in `title` | keep; title-only reason is invisible on touch |
| One-node note | `rows.length===1` | `Add a second node` | — | **replace** with first-run band (13 §2) |
| Stale/offline note | `staleCount`, `offlineCount` | — | — | keep; counts from the full read |
| Swarm-unavailable line | `clusterUnavailable` | `Retry` | — | keep |
| Filter chips ×4 | `rows` (All/Online/Stale/Offline) | `setFilter` | **`useState`, not URL** | **rewrite** to `?presence=`; vocabulary ≠ 13's list |
| Static-forecast footer | `capacityForecast` | — | `capacityLine===null` fallbacks | **move** to Capacity tab as header text |

Sort: only `comparePresence` orders rows (`nodes-view.tsx:134`,
`node-presence.ts:73-84`) — this-node → online → stale → offline, then
`lastSeenAt` desc. Nothing is sortable; no `aria-sort`; 13 wants this node last.

Empty / first / filtered: `totalCount===0` → `EmptyState` "No nodes registered
yet" with one `Add a node` (`nodes-table.tsx:86-98`); a filter that matches nothing
→ `FilteredEmptyState`; one row still renders a one-row table under the caveat
band. `NodesSkeleton` is a bare `PageFrame` (`nodes-view.tsx:77-85`), so header
and table shift on load.

### 2.4 Join flow (`add-node-dialog.tsx`)

Four screens: read-only notice (non-admin); pre-grant explanation + `Issue join
token`; grant panel with command + copy, token + copy + `expires` badge, and a
four-stage watch (grant/mesh/swarm/ready, diffed against the issue-time snapshot,
`:124-174`); the `JoinTokensList` ledger (id, status, revoke) and a `Close`/`New
token` footer. Delete only the "QR — not rendered" block (`:288-298`, 13 §3); the
process-local ledger note (`:339-344`) stays.

### 2.5 Membership and Capacity tabs — neither exists

`route.info.ts:8-11` declares `fleet|membership|capacity`; `WithLegacyRedirects.ts:13,15`
send `/dashboard/cluster` and `/dashboard/network/mesh` to `?tab=membership`, and
`nodes-view.tsx` never reads it: 2 advertised entry points, 0 bands, 0 rosters, 0
ledger rows. Every needed read already exists (`clusterSnapshot.managerCount`,
`.master`, `.membership`, `useClusterMaster`, `useSwarmConfig`, `useIngress().mesh`).

The only capacity UI on `/nodes` is the footer paragraph (`nodes-view.tsx:415-446`).
Its arithmetic is `ceiling − reserved − largest` (`_utils/capacity.ts:38-76`), but
`cluster_server_allocations` has a **unique index on `serverNodeId`**
(`packages/nest/schema/src/global/fleet/cluster.ts:264-267`), so `largest == reserved`
and headroom reads `ceiling − 2×budget`; the API's admission check subtracts one
allocation (`fleet.service.ts:225-232`). Worse, `reserved` sums only **enabled**
rows (`fleet.repository.ts:86`) while the tab's `footprints` include disabled ones
(`node-capacity-tab.tsx:211-217`): the two halves are different sets.

### 2.6 Node workspace (`node-detail-view.tsx`)

Header: back link, `eyebrow="Node"`, title = name, description = local/remote
sentence + `CopyableMono` id, badge = `ScopeLabel scope="node"` **and**
`PresenceBadge` (`:201-206`) — the name appears in the title and again inside the
badge (`ScopeLabel.tsx:25-31`). Tabs (`:219-229`): Overview, Capacity, Deployments,
Swarm resources (`?tab=fleet`), Configuration.

| Tab | Sections in render order | Reads | Verdict |
|---|---|---|---|
| Overview | Network card; "Identity and registry" 5 rows; Allocation table (5 cols) | ingress, `listServers`, `listAllocations` | delete identity card (13 §3); it repeats header id, registry status, engine badge |
| Capacity | Forecast card (Ceiling/Reserved/Largest/Headroom); ceiling editor (2 inputs, 1 save); allocations table (5 cols) | `listServers`, `listAllocations` | keep order; no allocation editor, so "No allocation" is terminal |
| Deployments | one card, table 5 cols, `All deployments` link | `deploymentEndpoints.list` `limit:10` (`:113-123`) | fold into Workloads; link loses the node filter |
| Swarm resources | scope badge + remote caveat; `StatStrip` ×5; services table ×5; tasks table ×5 | `useNodeResources` | merge into Workloads; strip banned by `apps/web/AGENTS.md` |
| Configuration | labels textarea + save; local-config 6 rows **or** empty state; "Working with a node" card | `useUpdateClusterNode`, `useMeshNodeConfig` | keep labels; delete the 3-paragraph card |

Element-level copy defects: the Overview empty state says "Grant one from this
node's Capacity tab" (`node-overview-tab.tsx:143`) but that tab only sets a
ceiling; the labels parser says a reserved key needs "the role and ingress
controls" (`node-config-tab.tsx:66-71`), which exist on no tab, though `updateNode`
already accepts `platformRole` and `ingress` (`contracts/fleet/modules/cluster/index.ts:243-249`).

## 3. Target specification, in render order

`?tab=fleet`: header (title, "n live / n registered · narrowest headroom", `Add
node`, `⋯`) → quorum line → tab strip `Fleet · Membership · Capacity` (nuqs `push`)
→ presence chips (`?presence=`, `replace`) → table `Node · Status · Capacity ·
Seen · ⋯`, risk-sorted → one-line footer. Zero nodes: `EmptyState` + "a fleet is
one machine to start"; one node: first-run band with the three join stages.

`?tab=membership`: verdict band (`WRITABLE / AT RISK / READ-ONLY`, reachable/total
managers, majority, tolerated) → master line (name, term, elected, heartbeat age) →
manager roster (promote/demote) → member roster with three plane columns (mesh
address/link, swarm role + availability, registry, joined age) → inline join at
`&join=1` → mismatch filter at `&plane=mismatch`.

`?tab=capacity`: `Name · committed/ceiling · bar · headroom` per node,
over-committed first, "no ceiling" last with `Set a ceiling`, disabled allocations
named in a trailing count, live tick only when `metrics.reportedAt` exists.

`/nodes/[id]?tab=workloads`: scope chip, state word, id, hostname; services, tasks,
deployment runs — one vocabulary ("task", "replica"), `All deployments` keeps the
node filter. `?tab=capacity`: ceiling vs engine capacity, bar + live tick,
allocation editor, collapsed placement. `?tab=settings`: label chips with reserved
keys read-only beside role and ingress selects, local config when `isLocal`,
danger zone last.

## 4. Defect ledger

| # | Defect | Evidence | User-visible consequence |
|---|---|---|---|
| D1 | `?tab` enum declared and read nowhere; two legacy redirects target it | `route.info.ts:10`; `nodes-view.tsx` has no query read; `WithLegacyRedirects.ts:13,15` | `/dashboard/cluster` and `/dashboard/network/mesh` both land on the fleet list; a bookmark to membership silently shows the wrong page |
| D2 | 8-column table with an "Open" column that duplicates the name link | `nodes-table.tsx:111-118`, `:194-202` | two tab stops per row for one destination; the table cannot fit 768 px |
| D3 | Three state vocabularies for one machine in one row (Presence, Engine, Registry) and two more in the detail header/card | `nodes-table.tsx:112,113,115`; `node-detail-view.tsx:204`; `node-overview-tab.tsx:101-108` | "Online / Drained / registered" side by side; the operator cannot tell which one is the machine's state |
| D4 | `pause` folds into `drained` | `node-engine-state.ts:21-23` | a paused node reads **Drained**; the next engineer looks for tasks that were never rescheduled |
| D5 | Reserved-label error points at "the role and ingress controls" | `node-config-tab.tsx:66-71` | the sentence names two controls that exist on no tab; the operator cannot save the label or find the alternative |
| D6 | "No allocation … grant one from this node's Capacity tab" | `node-overview-tab.tsx:143`; no upsert call site (`hooks.ts:119-135` unused) | the CTA leads to a page that can only set a ceiling; the node stays unallocatable |
| D7 | Forecast double-counts the only allocation and mixes enabled with all rows | `capacity.ts:44-76`; `cluster.ts:264-267`; `fleet.service.ts:225-232`; `fleet.repository.ts:86`; `node-capacity-tab.tsx:211-217` | an 8 vCPU ceiling with one 2 vCPU budget reports 4 left, and a disabled budget can make headroom negative while "Reserved" reads 0 |
| D8 | `metrics` returned, never rendered | `fleetServerSummarySchema.metrics` (`contracts/fleet/modules/nodes/index.ts:47`); no reader in `nodes-view.tsx` | the only real measurement the platform holds is invisible; capacity is all arithmetic |
| D9 | Fleet filters live in `useState`; chip vocabulary omits Down and Drained | `nodes-view.tsx:57-64,114` | a filtered view cannot be linked, and a drained node is reachable only via "All" |
| D10 | Deployments tab presents a 10-row window as the node's deployments | `node-detail-view.tsx:113-123`; `node-deployments-tab.tsx:51` | "no deployments" vs "none in the last 10" are indistinguishable; the total is never shown |
| D11 | `StatStrip` on a node tab: Services/Tasks hint says "swarm-wide" but both reads are node-filtered; Images/Networks/Volumes are the dashboard host's | `node-fleet-tab.tsx:112-143`; `swarm-fleet.ts:96-127` | five numbers, three scopes, no way to tell which belong to the node |
| D12 | "In the mesh: N replicas" reads a live SSE snapshot | `node-detail-view.tsx:234-240` | a transient count is printed as a node registry fact |
| D13 | Detail header repeats the node name in title and badge, and the Overview repeats the id/status/engine | `node-detail-view.tsx:187,203`; `node-overview-tab.tsx:89-108` | the same four facts twice in the first viewport |
| D14 | Drain confirmation names a moving-task count but no destination; toast is the only progress | `node-lifecycle-guard.ts:114-120`; `node-lifecycle-dialog.tsx:158-165` | draining into a node with no headroom looks identical to a safe drain |
| D15 | `suspect`, `draining` registry statuses render as raw enum badges | `nodes-table.tsx:60-69`; `fleetServerSummarySchema.status` | the UI prints `suspect` in a neutral outline badge; no tone, no explanation |
| D16 | `Add node` disabled reason exists only in `title` | `nodes-view.tsx:262-267` | on touch and for keyboard users the button is simply dead |

## 5. New features & actions (not proposed in wave 3)

| # | Capability | Value | Surface | Data | Effort |
|---|---|---|---|---|---|
| 1 | Sortable columns with `aria-sort` and `?sort=risk,node,seen,headroom` | risk order is the default, not the only order; comparison is the table's job | fleet table headers | `nodes-view` memo | S |
| 2 | Ceiling ↔ engine reconciliation ("engine reports 7.6 vCPU / 16 GiB; ceiling 8.0") and refuse a ceiling above engine capacity | the ceiling is currently free text that can exceed the machine by 10× | capacity tab, above the editor | `clusterNodeSchema.capacity` (`cluster.schema.ts:39-43`), already returned | S |
| 3 | Disabled-allocation line on the ledger and node bar ("1 disabled, 32 vCPU, not counted") | makes D7's set mismatch visible instead of an unexplained number | fleet ledger + node capacity | `listAllocations` rows (`isEnabled`) | S |
| 4 | Fleet search `?q=` over name, id, hostname, label | with 40 nodes the presence chips are not a lookup; wave 3 never proposed search on Fleet | fleet header | existing `listServers` + labels | S |

Skipped: per-node charts (37 #6), admission queue UI (14/27), tag editor (37 #2).

## 6. Acceptance criteria + cross-slice notes

1. Both new tabs render their own surfaces; both legacy redirects land on a band,
   and an unknown `?tab` falls back to fleet in one history entry.
2. Five columns, no "Registry", no "Open"; each row is one keyboard-reachable link
   with a focus ring and one `⋯`.
3. One fixture node prints one state word and one tone on list, header and
   Overview; `paused` never reads `drained`.
4. `?presence=stale` survives reload; a chip count equals `rows.length` for that
   predicate on the full registry read, not on a page.
5. `metrics.cpuUsage=0.8` shows the tick at 80 %; `metrics:null` shows no tick and
   no "0 %"; `ceiling − committed` matches Fleet, Capacity and `checkMyAdmission`.
6. Every "grant/manage allocation" sentence points at a control that exists on the
   page it names, and every reserved label has its live control beside it.
7. Drain names the moving count **and** one destination with headroom, or refuses;
   the workspace shows it progressing without a manual refresh.
8. No tab under `/nodes` renders a registry-status badge; no capacity on Membership.

Cross-slice: 13 owns the table and status module, 14 the band/rosters/join flow, 37
the ledger arithmetic and editor. Slices 21/23/27 audit the table, numbers, dialog.
