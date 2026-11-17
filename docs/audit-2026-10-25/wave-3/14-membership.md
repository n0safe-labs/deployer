# 14 — Membership: cluster, quorum, mesh

Wave 3 · surface: `/nodes?tab=membership` · baseline: `ui-wave-2` worktree.
Membership is a URL with nothing behind it: `route.info.ts:7` declares
`tab: fleet|membership|capacity`, `WithLegacyRedirects.ts:13,15` send
`/dashboard/cluster` and `/dashboard/network/mesh` there, `navigation.ts:153`
advertises it, and `NodesView` reads a `useState` presence filter instead.

## 1. Modern direction

**Idea: one roster, three memberships.** A node belongs to three planes that
fail independently — the WireGuard mesh, the Swarm, the platform registry. The
UI blends them into one badge, so it cannot say the one thing that matters:
*the cluster lost a manager but the machine is fine*. Membership keeps them
apart: one row per member, three plane columns joined on platform node id, and
the page's single verdict is the control plane's writability.

```
Nodes   Fleet │ Membership │ Capacity                          updating · 12s
 ● WRITABLE    3 of 3 managers reachable · majority 2 · 1 more may fail
 Master  node-a1b2 · term 42 · elected 2 h ago        [Promote…] [Drain…]
MEMBERS                                  plane: [all] [mismatch] [search]
Member        Mesh                 Swarm                 Registry   Joined
node-a1b2   ● direct  10.8.0.2     manager · master      active     14 d
node-d4e5f6 ● relay   10.8.0.3     worker · drain (2)    active      9 d
phone-…     ● direct  10.8.0.9     —                     —           — operator
```

- **Type and colour**: the verdict is the largest text (`text-title`, tabular
  numerals); counts are mono; rows are 40 px with 12 px plane labels over 13 px
  values, no card per member. Near-monochrome: amber only for `AT RISK` (one loss
  from read-only), rose only for `READ-ONLY` or contradicting planes, primary only
  for the master's 2 px leading rule.
- **Density and motion**: one readout band, managers (3–5 rows), then members;
  join is one collapsed line that expands in place, placement a second view of
  the same tab. An SSE-arrived member fades in 120 ms with one hairline flash; a
  verdict tone change is instant — a fading safety state lies about when the
  cluster stopped accepting changes.
- **Mobile**: verdict stacks to two lines (state, then master) with verbs in a
  sheet; rows become name + three plane dots + `⋯`; drain and participation edits
  are refused below `md` (read + promote only), matching D11.

**How this differs from the fleet list.** Fleet answers "is this machine present
and how much headroom has it"; Membership answers "can the cluster still decide,
who is inside, and how does a new member get in".

| | Fleet (`?tab=fleet`) | Membership |
|---|---|---|
| Row is | a registry node | a member: node, manager or operator |
| State | presence + engine + capacity | three independent plane columns |
| Verdict | none (a list) | one: writable / at risk / read-only |
| Actions | open, add node | drain, pause, promote, demote, remove, issue token |
| Orphans | cannot appear | first-class: mesh-only operator, swarm-only node |
| Freshness | 10–15 s reads | SSE for control plane and arrivals |

The rule against duplication: **Fleet never renders a Swarm role, Membership
never renders capacity.** Fleet keeps presence and allocation; the `⋯` lifecycle
menu moves onto the manager roster and the node header.

## 2. Page organisation

**Decision: a tab, with a band inside it — not a page, not a separate cluster
surface.** A page would re-add the route wave 2 deleted and split one question
across two navigations; a band on Fleet would put membership controls on a
presence list. The tab is `?tab=membership`, using the node workspace's `Tabs` +
nuqs pattern, so it is deep-linkable and Back walks it.

| Surface | The job it does | State | Reads |
|---|---|---|---|
| `QuorumReadout` (band) | can the cluster still decide; what the next manager loss costs | `?tab=membership` | `cluster.listNodes`, `getMaster`, `swarmConfig` |
| `ManagerRoster` | who holds Raft, who is master, who is unreachable; promote/demote | same | `listNodes`, `getMaster` |
| `MemberRoster` | three-plane roster, mismatch filter, repairs | `&plane=mismatch` | `ingress.mesh.members`, `listNodes`, `nodes.listServers` |
| `JoinFlow` | issue a single-use token → command → arrival watch → name it | `&join=1` | `issueJoinToken`, `listJoinTokens`, `revokeJoinToken`, topology stream |
| `ParticipationRow` | how *this* node takes part: create/join, policy, advertise, converge | `&edit=participation` | `swarmConfig.stream`, `.set` |
| `PlacementView` | service → tasks → nodes, and why a task is missing | `&view=placement&service=&node=` | `services.list`, `tasks.list` |
| Node workspace · Membership block | one node's role, master flag, availability, joined, link path | `/nodes/[nodeId]` | same roster row |
| Operations · Inbox | capacity admissions stay decided there; deep-link into Capacity | `?type=admission` | unchanged |
| Command center / header | one verdict sentence, no roster | shell | `cluster-health` |

Deleted from the target tree: **`/nodes/join-requests`** (`REDESIGN.md:63`).
There is no join-request API; node entry is token redemption, and the only queue
in the contracts is *capacity* admission, which already has a home.

## 3. Destructive actions

| Delete | Evidence | Why | Prerequisite |
|---|---|---|---|
| `nodes/_components/nodes-nav.tsx`, `nodes-nav-live.tsx`, `nodes/layout.tsx` | one item, browser-only wrapper, layout exists for the strip | they exist only to host a tab that was never built | query-tabs inside `nodes-view.tsx` |
| `components/dashboard/MeshPulse.tsx`, `mesh-pulse-model.ts` | zero importers | a third presence model nobody renders | `membership-status.ts` + roster |
| `useMeshPeers`, `useMeshMembershipSnapshot` (+ endpoint keys) | `hooks.ts:37,92`, zero consumers | two extra reads of the roster the SSE topology stream already pushes | `MemberRoster` reads ingress + stream |
| `node-presence.ts`, `node-engine-state.ts`, `platform-verdict.nodeEvidence` | 5 min/24 h vs a 10 min constant; `pause` collapses to `drained` | two thresholds and four vocabularies for one question | `membership-status.ts` (Phase 0) |
| Fleet table's Actions column | `nodes-table.tsx`, last cell | swarm lifecycle on a presence list; the cell cannot explain why it is disabled | roster + node header mount `NodeActionsMenu` |
| `NodeFleetTab` and the `fleet` node tab | duplicates placement; its artifact strip is only exact for the local node (`node-fleet-tab.tsx:104`) | one placement renderer, honest scope | `PlacementView&node=` |
| `network/_components/join-paths-card.tsx` mount | join is membership's question, not reachability's | Network keeps a one-line link | `JoinFlow` renders it |
| the "QR not rendered" paragraph | `add-node-dialog.tsx` | apologetic filler about a feature nobody promised | — |
| `HeaderLiveStatus`'s "reachable" claim | it means "the API answered", not "a manager is reachable" | the shell would state a control-plane fact it did not check | feed it the `cluster-health` verdict |
| planned `/nodes/join-requests` | no contract | never build it | — |

Net: three nav/layout files, two orphan components, two unused hooks, one node
tab, one dialog wrapper — nothing replaced by a new page.

## 4. New features & actions

| # | Capability | User value | Surface | Data / API | Effort | Depends |
|---|---|---|---|---|---|---|
| 1 | **Quorum forecast ladder** | "3 managers, 1 down → 0 more may fail" is decidable today; the band also names which loss flips it read-only | Quorum readout | `listNodes` + `getMaster` + `quorumInfo` | S | `cluster-health.ts` |
| 2 | **Master card** | Term, elected-at, heartbeat age and `suspect` instead of a bare count; "promote a worker" minted from the same guard | Manager roster header | `getMaster` (hook exists unused), `swarmConfig` | S | #1 |
| 3 | **Drain wizard** | See the tasks that will move *and where they can land*, then drain, watch them go, then remove — the API already refuses the unsafe cases | Row `⋯` → sheet; node header | `drainNode` + `tasks.list({nodeId})` + `streamTasks`; `movingTaskCount` exists | M | #1 |
| 4 | **Placement view** | "2/3 running" becomes which node is missing, its slot, desired→state, age and error, filterable by node or service | `&view=placement` | `services.list` + `tasks.list({serviceId\|nodeId})` | M | identity helper |
| 5 | **Task failure explainer** | Raw engine strings ("no suitable node", "sandbox join failed") get a cause and a next action, in the roster and in Activity | Placement rows, Activity | pure `explainTaskError`; no API | S | none |
| 6 | **Verifiable join flow** | Token issue, command, and a four-stage arrival watch survive as an inline panel instead of dying with a dialog; the ledger is listed and revocable | `&join=1` | existing issue/list/revoke + topology stream; ledger must persist (today it is process-local) | M | token ledger storage |
| 7 | **Plane reconciler** | Surfaces members one plane knows and the others do not (mesh-only operator, swarm-only node, registry-only dead row) with the repair for each | `&plane=mismatch` | three reads joined on node id | M | #1, #6 |
| 8 | **This-node participation** | *How this node joined* is only editable in the setup wizard today; read + change mode/policy/advertise with a converge state and a stated restart | `&edit=participation` | `swarmConfig.stream` / `.set` (shipped, unused) | M | #1 |

## 5. Implementation plan

**Phase 0 — facts.** `nodes/_utils/membership-status.ts` returns
`{ presence, engine, scheduling }` from registry + mesh + swarm evidence;
`cluster-health.ts` returns `{ state, managers, reachable, majority, tolerated,
writable, sentence }`, lifting `quorumInfo`/`managerImpact` out of
`node-lifecycle-guard.ts` so guard and band share the arithmetic. Tests cover
1/2/3/5 managers and `pause → paused`.

**Phase 1 — tab.** Render `Tabs` + `?tab=` in `nodes-view.tsx`; move the layout's
`metadata` into `page.tsx`; delete `nodes/layout.tsx`, `nodes-nav.tsx`,
`nodes-nav-live.tsx`. Acceptance: both legacy redirects render Membership, an
unset `?tab` is Fleet, and Back preserves the tab.

**Phase 2 — quorum and rosters.** `QuorumReadout`, `ManagerRoster`,
`MemberRoster`; wire `useClusterMaster` and `useSwarmConfig`; move
`NodeActionsMenu` off the fleet table; delete `MeshPulse*`. Acceptance: 3
managers with 1 `down` reads "2/3 · majority 2 · 0 failures tolerated · changes
blocked", the last manager cannot be demoted, and no fleet row renders a role.

**Phase 3 — join and participation.** Extract the body of `AddNodeDialog` into an
inline `JoinFlow` (one-shot token, stated), delete the dialog wrapper, move
`JoinPathsCard`, build `ParticipationRow` on `swarmConfig.stream`/`.set`.
Acceptance: the watch survives every interaction; issued tokens are listed and
revocable; `create + worker` is impossible per `swarmParticipationIssues`.

**Phase 4 — placement and node workspace.** `PlacementView`; delete
`NodeFleetTab` + the `fleet` tab (map it to Overview); add the Membership block to
the node Overview. Acceptance: one placement table; node-scoped links keep the
filter.

**Phase 5 — cleanup.** Delete `node-presence.ts`, `node-engine-state.ts`,
`useMeshPeers`, `useMeshMembershipSnapshot` + endpoint keys,
`platform-verdict.nodeEvidence`, the QR paragraph. Acceptance: no importer
remains for any of them.

## 6. Acceptance criteria

1. `/dashboard/cluster` and `/dashboard/network/mesh` both 308 to
   `/dashboard/nodes?tab=membership`, which renders the readout band.
2. With 3 managers and 1 down, the band states reachable/total, majority and
   tolerated failures; losing one more reads `READ-ONLY` in words, not colour.
3. Swarm roles appear only in Membership and the node workspace; capacity never
   appears in Membership.
4. Every row shows its three planes; a mesh-only operator and a registry-less
   node are visible, each with a stated repair.
5. Draining previews the task count and refuses removal while tasks remain; the
   last manager cannot be demoted or removed from either mount.
6. Join is inline, lists issued tokens, and marks grant → mesh → swarm → ready
   independently.
7. Participation is readable without the setup wizard, refuses `create + worker`,
   and states that a change converges and may restart.
8. `bun x turbo run lint type-check test --filter=@deployer/web` passes; the
   deleted modules have no importers.

## Cross-slice notes

- 15 Network: roster moves here; Network keeps lanes, exposure and a link to
  `?tab=membership&plane=mismatch`. Join-path availability is membership's (it is
  about entering); dial targets stay with reachability.
- 13 Nodes: Fleet loses its Actions column and `fleet` tab; presence and capacity stay.
- 12 Shell / command center: one verdict sourced from `cluster-health`, replacing
  `HeaderLiveStatus`'s API-availability claim and the overview's duplicate item.
- 27 Operations: capacity admissions keep their Inbox dialog; no second queue.
- Open: does drain belong to platform admins or the node's owner (the contract
  does not distinguish)? Is a `suspect` master amber or its own tone?
