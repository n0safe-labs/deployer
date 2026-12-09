# P04 — Fleet pages

Read-only audit of the dashboard's Fleet section. Baseline: `rewrite-v3` at
`6f3cab88b`; every citation was read from `git show HEAD:<path>` unless marked
otherwise. The working tree was clean when the audit began; other workstreams
modified the product tree while it ran, so all findings stay on the committed
baseline. No builds, tests or installs were run.

Pages owned: `/fleet`, `/fleet/activity`, `/fleet/admissions`, `/fleet/cleanup`,
`/fleet/containers`, `/fleet/containers/[containerId]`, `/fleet/events`,
`/fleet/images`, `/fleet/membership`, `/fleet/mesh`, `/fleet/networks`,
`/fleet/nodes/[nodeId]`, `/fleet/provision`, `/fleet/services`,
`/fleet/services/[serviceName]`, `/fleet/volumes`.

Method: page → domain hooks → `packages/contracts/bff` → BFF controller/service →
tier service → runtime/node-agent → DB. A page is "wired" only where all links
exist. Loading/error/empty/denied, URL state, pagination, confirmations,
capability gating and partial-failure reporting were checked per page.

---

## 1. Per-page scorecard

`P0` broken/security/data loss · `P1` major missing functionality · `P2`
UX/consistency · `P3` polish.

| Route | Verdict | Priority | Evidence | Concrete change |
|---|---|---|---|---|
| `/fleet` | ENHANCE | P2 | `apps/dashboard/src/app/(app)/fleet/page.tsx:88-101,302-306,356-380`; `apps/api/tier/bff/src/modules/fleet/fleet.mappers.ts:166-220` | Gate actions by capability; show a stale-refetch banner; surface memory/running containers/agent version already in the payload; replace the static cleanup promo with last-run/disk state; pass `movingTasks` into the action dialogs |
| `/fleet/activity` | ENHANCE | P1 | `apps/dashboard/src/domains/fleet/hooks.ts:226-232`; `.../fleet/activity/page.tsx:90,102-119,208-214` | Add an explicit Reconnect that restarts the stream; keep a stale-read banner; add search; expose all activity sources (not just four); link rows to container/image/service/cleanup run |
| `/fleet/admissions` | ENHANCE | P1 | `.../fleet/admissions/page.tsx:65,73-75,111-120`; `apps/api/tier/bff/src/modules/fleet/services/fleet.service.ts:1363-1365`; `apps/api/tier/fleet/.../fleet.repository.ts:255-275` | When the request named no node, require the reviewer to pick one before approving; show requester, reviewer, decision node and node capacity/status; paginate; fix "join requests" loading copy |
| `/fleet/cleanup` | ENHANCE | P2 | `.../fleet/cleanup/page.tsx:40-44,55-64,132-148`; `domains/docker-cleanup/hooks.ts:24-38` | Poll status/history while a run is in progress; cursor-paginate history; capability-gate Run/Save; expose `nextCheckAt` instead of deriving it |
| `/fleet/containers` | ENHANCE | P1 | `.../fleet/containers/page.tsx:212-217,247,303-310`; `apps/api/tier/bff/src/modules/fleet/fleet.mappers.ts:390-408`; `apps/api/tier/runtime/.../docker-container-resolution.ts:124` | Fix the false "on this node" scope (add local-only reads or node attribution); return ownership/capability-aware actions with reasons; link managed rows to their service; sort "Created" by the value displayed; one logs implementation |
| `/fleet/containers/[containerId]` | ENHANCE | P2 | `.../containers/[containerId]/page.tsx:123`; `_components/container-actions.tsx:14`; `domains/fleet/hooks.ts:393-400` | Invalidate `containers.detail` after actions; add unpause/kill/remove; link node and service; stream logs; explain the exec-approval path instead of a generic shell failure |
| `/fleet/events` | **REMOVE (merge)** | P1 | `.../fleet/events/page.tsx:154-169,276-328`; `domains/fleet/swarm-hooks.ts:63-88` | The page promises "as it happens" but the hook is a one-shot read. Fold into Activity as a "Raw engine events" view (search/attributes/export/detail sheet) and redirect the route |
| `/fleet/images` | ENHANCE | P2 | `.../fleet/images/page.tsx:57-75,218-231`; `packages/contracts/bff/modules/fleet.ts:822-840` | Surface `securityScan: skipped` on pull; add sort and Refresh; either add dry-run/min-age/history to prune or defer destructive prune to `/fleet/cleanup` |
| `/fleet/membership` | ENHANCE | P1 | `.../fleet/membership/page.tsx:462-467,539-551`; `packages/auth/src/authz/definition.ts:415-419`; `_components/issue-token-button.tsx:42,67` | Gate join-token/guest controls by capability; label node revocations as node revocations; align guest TTL with the agent; move the mesh-member table to Mesh; state the viewing node |
| `/fleet/mesh` | ENHANCE | P2 | `.../fleet/mesh/page.tsx:140-176`; `_components/mesh-topology.tsx:46-99`; `domains/fleet/mesh-hooks.ts:21,38-41` | Make topology failure retryable and show snapshot age; stop claiming the topology "never polls" (the tier polls the agent every 3s); show one peer table, not two; link topology nodes to node detail |
| `/fleet/networks` | ENHANCE | P2 | `.../fleet/networks/page.tsx:77`; `domains/fleet/swarm-hooks.ts:57`; `_components/network-sheet.tsx:34` | Fix the "this node" scope; add server pagination/filter (500-row cap today); link attachments to container detail; key topology by container id; correct the driver/scope vocabulary |
| `/fleet/nodes/[nodeId]` | ENHANCE | P1 | `.../fleet/nodes/[nodeId]/page.tsx:161-188`; `apps/api/tier/bff/src/modules/fleet/fleet.mappers.ts:174,203-219` | Never render "not in the fleet" when `notChecked` contains `nodes`; make the quorum guard use `reachableManagers`/`state`; add FleetTabs; dedupe Usage vs Resources; link tasks to services/containers |
| `/fleet/provision` | ENHANCE | P1 | `.../fleet/provision/page.tsx:422-425,477-479,602-617,743-773`; `apps/api/tier/fleet/.../cloud-provisioning.service.ts:399-432,606-623` | Never render a failed read as "No … yet"; typed server-name confirmation on destroy; adoption/recovery for provider-created orphans; filters/sort; link servers to nodes |
| `/fleet/services` | ENHANCE | P2 | `.../fleet/services/page.tsx:72-88,268-275`; `packages/contracts/bff/modules/fleet.ts:586` | Rename "Swarm services"; display `failedTasks` and health; link nodes; paginate/stream; capability-gate actions; stop presenting it as an equivalent control surface to `/services` |
| `/fleet/services/[serviceName]` | ENHANCE | P1 | `.../fleet/services/[serviceName]/page.tsx:319,348-351`; `apps/api/tier/bff/src/modules/fleet/services/fleet.service.ts:1033-1044` | Correct "every running task" (at most five, local node only) and surface per-task log failures; make "Configuration" real or rename it; link tasks to nodes/services; make the scale preview honest |
| `/fleet/volumes` | **REBUILD** | **P0** | `.../fleet/volumes/page.tsx:48,172-188`; `domains/fleet/hooks.ts:404-415`; `apps/api/tier/bff/src/modules/fleet/services/fleet.service.ts:1448-1453`; `apps/api/tier/fleet/.../cluster.service.ts:855-860` | A mesh-merged, unattributed volume list is removed **by name on the console node**. Add node attribution and node-routed removal, or restrict to local volumes; disable in-use removal with a reason; typed confirmation |

---

## 2. Per-page findings

### `/fleet` (nodes overview) — ENHANCE, P2
- **Wiring: real.** `useFleetOverview` → `fleet.overview` (`packages/contracts/bff/modules/fleet.ts:859`) → BFF controller (`.../fleet.controller.ts:29-42`) → `FleetService.overview` (`fleet.service.ts:215-225`) → fleet `listServers`/metrics, `cluster.listNodes/getMaster`, mesh snapshot and pending admissions. No mock branch.
- **Safety:** actions come from server-computed `node.actions` and only allowed ones render, but there is no capability gate on the page; a viewer sees Drain/Delete and gets a 403. Node removal is typed-confirmed, but a partial removal reports through the *success* toast (`domains/fleet/hooks.ts:263-266`).
- **State:** all nodes in one payload, client-side filter/sort; no paging. A failed refetch keeps stale rows silently (`page.tsx:302-306`).
- **UX:** the static "Docker cleanup" promo is a link, not information. Memory, running containers, engine state and agent version are already in `FleetNode` but not shown. Node detail has no active tab because Nodes is `exact: true` (`_components/fleet-tabs.tsx:10`).

### `/fleet/activity` — ENHANCE, P1
- **Wiring: real, including live.** Paged read `/fleet/activity` → runtime `activity.list` → `docker_runtime_activities`; live `/fleet/activity/stream` → runtime activity domain → Docker/mesh relay, with a separate persistence subscriber. Server emitter confirmed.
- **P1:** the stream's `retry: 3` (`hooks.ts:226-232`) exhausts and shows "Not updating", but Refresh only refetches the one-shot page (`activity/page.tsx:90,121-130`); there is no way to resume live without a reload. With cached rows, a list error is suppressed entirely (`:219-222`).
- **Scale:** server pagination and status/source filters, but only offset 0 receives live data, sources cover only container/image/volume/network, and no search. Rows are not clickable despite having resource subjects, so no deep links.
- **Redundancy:** this is the same runtime activity read as Events; cleanup runs also land in this table (`cleanup.run.*`, `.../cleanup/docker-cleanup.history.ts:87-125`).

### `/fleet/admissions` — ENHANCE, P1
- **Wiring: real.** Hooks → `fleet.admissions`/`fleet.admissions.resolve` → BFF (`fleet.controller.ts:74-87`, `:393-406`) → upstream `nodes.listAdmissionRequests/resolveAdmissionRequest` → conditional `UPDATE ... WHERE status='pending'`. Double-review is prevented in SQL.
- **P1 semantics:** the default "The node the request asked for" sends no `nodeId` (`page.tsx:65,73-75`). When the request named none, the BFF passes no `decisionServerNodeId` (`fleet.service.ts:1363-1365`), the upstream stores `null` (`.../fleet.service.ts:421`), and `listAllocationsForRequester` filters nulls out (`fleet.repository.ts:255-275`). The requester is approved but receives no allocation.
- **Safety/state:** node options exclude only `revoked` (`fleet.service.ts:428-433`), so draining/suspect nodes can be chosen; no free-capacity check despite the copy. Requester identity, reviewer and decision node are not rendered. The "cancelled" filter can never match because the BFF exposes only approved/rejected. Unpaginated, no search, manual refresh.

### `/fleet/cleanup` — ENHANCE, P2
- **Wiring: real end-to-end.** Hooks → `dockerCleanup.status/runs/run/updatePolicy/runDetail` → contract → controller → service with a local-node scope check → runtime cleanup with policy in `app_config`, engine prune, history table and a scheduler (`.../cleanup/docker-cleanup.scheduler.ts:35-61`).
- **Safety: strongest page in the section.** ConfirmDialog, explicit consequence, dry-run default, a saved dry-run lock a manual run cannot bypass, refusal while disabled or running, and per-scope `removed/planned` reporting. Gaps: no type-to-confirm for a live irreversible prune; Run/Save are shown to viewers; `canRun` ignores whether the policy has any scope (`page.tsx:55`); status has no schedule timestamp.
- **State:** fixed newest 50 runs, no cursor; nothing polls, so a scheduler-started run can look idle until Refresh. Stale status/history do get explicit banners, unlike most other Fleet pages.

### `/fleet/containers` — ENHANCE, P1
- **Wiring: real but the scope is wrong.** `fleet.containers` → runtime `docker.containers.list`; the resolution layer fans out across the mesh by default (`docker-container-resolution.ts:124`) and the private `localOnly` option is not exposed in any contract. The page says "on this node" (`containers/page.tsx:216`) and the contract header promises the serving node's engine (`fleet.ts:39-42`), but rows can come from any responding node and `FleetContainer` has no node field (`fleet.ts:337-355`).
- **P1 actions:** actions are status-only (`fleet.mappers.ts:390-408`). Platform-managed containers reject stop/restart/pause/kill in the runtime (`docker-containers.service.ts:49-55,219`), yet the dialog says "The platform may start it again"; remote containers' actions run on the local engine. Both are refusals the UI can predict.
- **State/UX:** server paging/search/status/sort and URL state are good. "Created" displays `createdAt` but sorts by `updatedAt`, which the contract omits. No managed/unmanaged filter, no bulk actions, no service link, and inline logs duplicate the detail tab.

### `/fleet/containers/[containerId]` — ENHANCE, P2
- **Wiring: real and the most valuable page in the section.** `containers.detail` → BFF → runtime `docker.entity.inspect` + `containers.inspect`; metrics are a real observable; files, processes and terminal map to real runtime procedures; the PTY is a real session.
- **Gaps:** actions invalidate only `FLEET`, not `containers.detail` (`hooks.ts:393-400`), so status and tab gating stay stale after start/stop/restart. Only start/stop/restart are exposed; no unpause/kill/remove. The terminal requires a server-side `container:exec` approval but the UI has no approval flow and reports a generic shell failure. A transient inspect failure renders "This container is not on the node."
- **UX:** strong config/metrics/files/shell, but no node link, image link or service context.

### `/fleet/events` — REMOVE (merge into Activity), P1
- **Wiring: real, snapshot-only.** `useFleetSwarmEvents` → `fleet.swarmEvents` → runtime `activity.list` filtered to `category = runtime-event`. No stub.
- **P1:** the page copy says events are reported "as it happens" (`events/page.tsx:169`) while the hook has no stream and no interval (`swarm-hooks.ts:63-88`). The runtime already exposes `activityStream`, so a live tail is possible but unused.
- **Why remove:** same underlying rows as Activity, narrower filter, same table/detail/export shape. It is the clearest merge candidate: one Activity page with a "Raw engine events" view, `/fleet/events` redirecting, and the existing detail Sheet retained.

### `/fleet/images` — ENHANCE, P2
- **Wiring: real and local.** `fleet.images` → runtime image list (local engine); scan status is a real stream. Pull and prune run against the fleet tier's engine.
- **Safety:** prune is a real ConfirmDialog with a safe-by-default "tagged" checkbox, but it bypasses cleanup's policy model: no dry-run, min age, exclusions or history. A manual pull returns `securityScan: {status:'skipped'}` and the sheet drops it, so the UI looks gated when it is not.
- **State/UX:** server paging/search, no sort, no Refresh (sibling drift). Digest is truncated with no copy. No "containers using this image" and no image detail route; the scan panel lives under `domains/swarm`, an odd ownership.

### `/fleet/membership` — ENHANCE, P1
- **Wiring: real.** Membership reads → BFF → mesh agent roster/directory, admissions, join tokens, plus DB names; issue/revoke token and guest map to agent admin-door calls. Join-token list/revoke is an in-memory ledger, disclosed in the page footer. No mocks.
- **P1 (a): guest TTL contradiction.** UI defaults to 4h and allows 24h (`issue-token-button.tsx:42,67`; `fleet.ts:797-799`), the BFF multiplies hours into `ttlMs` (`fleet.service.ts:1407`), but the node-agent `roster/token` schema caps `ttlMs` at 1h (`packages/contracts/node-agent/mesh/roster/token.ts:9-14`). The default 4-hour guest should be rejected by the agent.
- **P1 (b): RBAC and mislabelling.** `join-token:reveal` and `node:revoke` are superAdmin-only (`authz/definition.ts:415-419`), yet the controls render for admin/operator, who then get 403s and a permanent "join tokens not checked" state. The "Guest admissions" table includes `kind: 'node'` rows but labels every revoke "Revoke guest" with guest-only consequences (`page.tsx:462-467,539-551`); revoking a node reads as a harmless guest action.
- **State/UX:** members and guests are unpaginated; only token search is in the URL; no scope shown; contract `scope`/`isSelf`/`observedAt` are unused. When the agent is unavailable the BFF discards even the local self node, so "No member is connected" can be false. The name mixes mesh membership with join/access.

### `/fleet/mesh` — ENHANCE, P2
- **Wiring: real, "live" only client-side.** Peers/local/topology/lookup → `mesh-view` → fleet tier, which polls the agent every 3s and exposes an observable. `mesh-hooks.ts:21,38-41` saying the topology "never polls" is inaccurate; the client does not poll, the tier does.
- **P2:** a topology failure before the first snapshot shows "Connecting/Reconnecting" forever: the topology panel has no retry and the header Refresh refetches only peers/local (`mesh/page.tsx:140-176`). A stale snapshot has no `generatedAt` or age. No search/sort/pagination; contract supports `nodeIds` but the UI always passes `{}`.
- **IA:** peers appear twice (PeerTable and the Reachability panel's own table) plus topology nodes; the same member list is also on Membership. Vocabulary drifts Member/Peer/Node. Topology nodes are not links.

### `/fleet/networks` — ENHANCE, P2
- **Wiring: real read-only, mesh-merged.** `fleet.swarmNetworks` → runtime `docker.networks.list` plus containers for names → `DockerCatalog` mesh merge. Writes genuinely do not exist at runtime, so the disabled "Create network" with a reason is honest and exemplary.
- **P2:** page copy says "this node" (`networks/page.tsx:77`) while rows are mesh-merged; same-named networks/containers collapse. 500-row cap, no server pagination/filter/sort; `data.total` ignored. Attachments show `containerId` as text, not a link. Sheet calls every non-overlay/bridge driver "Host" and every non-swarm scope "local to this node" — misleading on a merged list.

### `/fleet/nodes/[nodeId]` — ENHANCE, P1
- **Wiring: real.** `fleet.node` → fleet `listServers/listAllocations/metricsHistory`, `cluster.listNodes/getMaster/listTasks`, mesh snapshot. `changeNode`, `updateNode`, `setCapacity`, `saveAllocation`, `deleteAllocation` all reach upstream. No mocks.
- **P1 false absence:** if the registry read fails but the engine read succeeds, a registry-id URL yields `node === null` and the page says "This node is not in the fleet" (`page.tsx:161-188`); the `NotChecked` banner renders only after a node is found (`:260-262`). This is a false claim, not a loading state.
- **P1 guardrail:** `nodeActions` uses total `managers`, not reachable managers (`fleet.mappers.ts:174,203-219`), although `FleetClusterSummary` carries `reachableManagers/majority/tolerated/state`. With two managers and one down, demoting/removing the reachable one is still offered. Node detail never renders cluster state, so a read-only cluster looks writable. `deleteAllocation` reports success regardless of `{ok:false}`.
- **UX/state:** 787 lines mixing identity, lifecycle, capacity, budget, usage, resources and tasks; Usage and Resources chart the same CPU/memory; no containers/images/networks/volumes tabs (the rewrite's own IA target put these at node scope); no evacuation status; no FleetTabs; task list client-side only; failed refresh with cached data is silent.

### `/fleet/provision` — ENHANCE, P1
- **Wiring: real and creates machines.** Overview → BFF → cloud accounts/servers/join readiness. Create inserts a `requested` row, calls Hetzner/DO, records provider id/IP; destroy verifies ownership labels; reconcile lists provider machines. Tokens are encrypted and never returned. No stub.
- **P1 empty-read lie:** `ReadError` is rendered (`page.tsx:477-479`), but both tables still render their EmptyStates (`:602-617,743-773`), so an outage says "No cloud account yet" and "No cloud server yet". The accounts failure is deliberately dropped when servers also fail (`:422-425`), masking both.
- **Safety/orphans:** destroy has a ConfirmDialog but no typed server-name confirmation (unlike node/service removal); the contract `confirm: true` is a schema literal, not proof of operator intent. If provider creation succeeds but the row update fails or the call times out, the row is `failed` with no `providerServerId`; reconcile counts the labeled machine as `unowned` and never adopts it, leaving a billable orphan that cannot be destroyed from the UI. Reconcile's per-account `failures[]` is reduced to a count in the toast. Account deletion is permanently blocked after any server history.
- **State/UX:** no URL state, search, filter, sort or pagination; create/requested rows need manual Refresh; test-token result lives only in component state; server rows have no account label and no node link because `CloudServerView` carries no node id.

### `/fleet/services` — ENHANCE, P2
- **Wiring: real.** `fleet.swarmServices` → `cluster.listServices/listTasks/listNodes`; scale/rollback/remove reach upstream cluster operations.
- **Gaps:** `failedTasks` is computed (`fleet.ts:586`, `fleet.mappers.ts:580-607`) but never displayed; no health column, node links, pagination/total, server-side filter or stream. `notChecked: ['nodes']` is ignored, so task node names silently degrade to ids.
- **Safety:** Scale/Rollback/Remove render for every authenticated user; the server enforces `Cluster.can('operate')` later. Global services disable Scale with no explanation. Remove is typed-confirmed; scale-to-zero is not called out.
- **IA:** not a pure duplicate of `/services` — that is the platform/deployment object, this is the raw swarm object — but the destructive surface overlaps `/services/[serviceId]/runtime`. Reposition as a read-mostly engine diagnostic view ("Swarm services"), cross-link both ways.

### `/fleet/services/[serviceName]` — ENHANCE, P1
- **Wiring: real, logs partial.** `fleet.swarmService` → `cluster.listServices/listTasks` plus the single runtime tier's `docker.containers.logs.list`. Logs cover at most five live tasks (`fleet.service.ts:1033-1044`), and the runtime client has no node routing, so remote tasks are not covered.
- **P1:** the panel says "Output of every running task" (`page.tsx:319`) and suppresses `NotChecked` when any lines exist (`:348-351`), hiding per-task failures. Copy and attribution must change or a fleet-wide service-log procedure is needed.
- **Safety:** Scale/Rollback/Remove render for all; rollback is offered without knowing whether a prior spec exists; `rolledBack:false` is toast-only. The scale preview passes empty constraints/existing tasks, showing an idealized spread; while the overview loads it falsely warns "No node is schedulable". UI cap 100 vs contract 1000.
- **UX:** "Configuration" contains only Networks (ports/mounts/update strategy/placement absent); "History" duplicates Tasks-with-past; no restart/force-update; tasks are plain text, not links. It does have FleetTabs, unlike node/container detail.

### `/fleet/volumes` — REBUILD, P0
- **Wiring: real read, unsafe write target.** `fleet.volumes` → runtime `docker.volumes.list` → `DockerCatalog`, which mesh-merges by default (`docker-catalog.ts:75`). `FleetVolume.id` is the Docker volume name (`.../docker-volumes.repository.ts:71`), and the merge dedupes by id, so same-named volumes on different nodes collapse into one unattributed row. The page says "on this node" (`volumes/page.tsx:48`).
- **P0:** removal passes the console node id (`hooks.ts:404-415`), `assertNodeTarget` only proves the BFF can reach that node, and the fleet tier removes **by name on its own engine** (`fleet.service.ts:1448-1453`; `cluster.service.ts:855-860`). Operator selects a row that may be node B's volume; the command deletes the same-named volume on the console node. Irreversible data loss.
- **Safety:** "Remove volume" is offered even when `usedBy > 0`; the dialog says the engine will refuse instead of disabling; no typed confirmation. Read and write take different tiers.
- **State/UX:** paging/search, no sort/Refresh/in-use filter; `usedBy` count only, container ids discarded.

---

## 3. Remove / merge / rename recommendation

**Remove as a standalone page**
1. **`/fleet/events` → merge into `/fleet/activity`.** Both read the same runtime activity table; Events is a category filter with a useful detail sheet. Make Activity the single timeline with views "Timeline" and "Raw engine events"; keep the parameter/attributes/export detail; redirect `/fleet/events` and remove the tab + deep link. This removes one of the two duplicate observability pages and one source of "is this live?" confusion.

**Split, do not merge**
2. **Membership vs Mesh.** Membership should mean *join and access*: join tokens, guests, overlay address, admission trail. Move the mesh-member table to Mesh, which already owns peers/topology/reachability; delete the duplicate peer table from the Reachability panel. Rename Membership "Join & access".
3. **Admissions → "Capacity requests".** Do not merge with Membership: different actor (requester vs guest), different decision (allocation vs admission). Renaming also disambiguates it from "guest admissions".
4. **Provision → "Cloud nodes".** It creates cluster nodes, so Fleet is the right home, but the money/credential surface should be operator-only in navigation and explicitly linked to nodes.

**Keep, but unify**
5. Containers / Images / Volumes / Networks stay separate inventory pages, but share one scope model and one attribution rule. Fixing the volume P0 (node attribution + node-routed removal) is a prerequisite; after that, destructive prune/remove should either gain cleanup's dry-run/history or link to `/fleet/cleanup` instead of duplicating it.
6. `/fleet/services` stays as the raw swarm diagnostic view; remove duplicate destructive controls or label them as the same server-enforced operation as `/services/[serviceId]/runtime`.

**Navigation**
7. The 13 tabs wrap to two lines at the 232px rail. Group them: *Nodes · Provision · Admissions · Membership · Mesh* (cluster), *Services · Containers · Networks* (workloads), *Images · Volumes · Cleanup* (storage), *Activity* (audit). `SectionTabs` already supports count badges (`packages/ui/src/dashboard/layout/section-tabs.tsx:66-68`) — use them for pending admissions and stale nodes. Add the missing Fleet destinations to `DEEP_LINKS` — Provision, Mesh, Services, Cleanup, Events (only six of the twelve Fleet destinations are listed today, `lib/nav.ts:324-363`).

---

## 4. Top 12 issues

1. **P0 — Volume removal can delete the wrong node's volume.** Mesh-merged volumes keyed by name, page labelled "this node", removal by name on the console node. `volumes/page.tsx:48`; `hooks.ts:404-415`; `fleet.service.ts:1448-1453`; `cluster.service.ts:855-860`; `docker-catalog.ts:75`. Fix: local-only reads or node attribution, node-routed removal, disable unattributed/in-use rows, typed confirmation.
2. **P1 — Node detail claims a node is absent when it could not be read.** `nodes/[nodeId]/page.tsx:161-188`, banner only after a node is found (`:260-262`). Fix: branch on `notChecked.includes('nodes')` before any absence claim.
3. **P1 — Quorum guard uses total managers, and node actions ignore cluster state.** `fleet.mappers.ts:174,203-219`; `fleet.service.ts:319-331`; `fleet.ts:119-128`. A degraded cluster can still be asked to demote/remove its only reachable manager. Fix: use `reachableManagers`/`state`, disable with a reason, show cluster state on node detail.
4. **P1 — Service logs are materially misrepresented.** "Every running task" is at most five, local-node only, with partial failures hidden when any lines exist. `services/[serviceName]/page.tsx:319,348-351`; `fleet.service.ts:1033-1044`. Fix copy/attribution and add a fleet-wide service-log procedure.
5. **P1 — Guest admission TTL is impossible.** UI defaults 4h / allows 24h; BFF forwards hours as `ttlMs`; node-agent caps at 1h. `issue-token-button.tsx:42,67`; `fleet.service.ts:1407`; `packages/contracts/node-agent/mesh/roster/token.ts:9-14`. Fix the cap and add an issue→redeem integration test.
6. **P1 — "Approved" can grant no capacity.** Default "keep requested" with no requested node stores a null decision node, which allocations ignore. `admissions/page.tsx:65,73-75`; `fleet.service.ts:1363-1365`; `fleet.repository.ts:255-275`. Require a node when none was requested; validate status/capacity.
7. **P1 — Container actions are offered where the runtime refuses them.** Status-only action mapping; platform-managed containers reject stop/restart/pause/kill; remote containers run actions locally. `fleet.mappers.ts:390-408`; `docker-containers.service.ts:49-55,219`. Return ownership/capability-aware actions from the BFF.
8. **P1 — "This node" is false for containers, volumes and networks.** Contract header and page copy promise one engine; runtime mesh-merges by default and exposes no public local-only selector. `fleet.ts:39-42`; `containers/page.tsx:216`; `volumes/page.tsx:48`; `networks/page.tsx:77`; `docker-container-resolution.ts:124`; `docker-catalog.ts:75`. Add node attribution or a local-only input.
9. **P1 — Events promises live but is snapshot-only.** `events/page.tsx:169` vs `swarm-hooks.ts:63-88`. Fix by merging into Activity's live stream, not by adding a second stream.
10. **P1 — Activity's live feed dies silently and cannot resume.** `retry: 3` then "Not updating"; Refresh only refetches offset 0. `hooks.ts:226-232`; `activity/page.tsx:90`. Add capped backoff plus an explicit Reconnect that restarts the subscription.
11. **P1 — Membership RBAC and revocation labelling are wrong.** SuperAdmin-only `join-token:reveal`/`node:revoke` controls render for admin/operator; node admissions are revoked under "Revoke guest" copy. `authz/definition.ts:415-419`; `membership/page.tsx:462-467,539-551`. Gate by capability, branch copy on `kind`, distinguish 403 from outage.
12. **P1 — Provision renders failed reads as empty infrastructure, and can orphan a billable machine.** `provision/page.tsx:422-425,477-479,602-617,743-773`; `cloud-provisioning.service.ts:399-432,606-623`. Never render "No … yet" when unread; add create-time recovery/adoption for labeled machines with no row.

**Systemic P2s (not in the twelve but pervasive):** no Fleet page uses `useAccessCapabilities` (`domains/access/hooks.ts:221`) even though destructive controls exist on seven pages; stale-refresh errors are hidden whenever cached data exists (overview, activity, events, containers, images, volumes, node detail, services); node and container detail omit `FleetTabs` while service detail includes it.

---

## 5. Backend / contract gaps

**Scope and removal**
- Runtime container/volume/network reads expose no public `localOnly`/`nodeId` selector, and `FleetContainer`/`FleetVolume`/`FleetNetwork` carry no node identity. `localOnly` exists only as an internal option (`docker-container-resolution.ts:107`).
- Volume identity is the Docker name; safe multi-node attribution and node-routed removal require a node id in the read and a target in the remove contract (`fleet.removeVolume` currently sends only `name` + the console node).
- Container list sorts by `updatedAt` (`fleet.service.ts:590`) but `FleetContainer` omits it; the page displays `createdAt`, so ordering is misleading.

**Actions and capabilities**
- `fleetNode.actions`/container `actions` are computed without caller capabilities, ownership or cluster reachability. Add per-action `allowed/reason` including protected-container and remote-node rules, or return a `denied` list.
- No capability field in cleanup status, fleet overview, provisioning or membership; the dashboard rule (`domains/access/hooks.ts:221`) cannot be applied consistently.
- `deleteAllocation` returns `{ok:boolean}` but the UI toasts unconditional success; `changeNode` returns only `failedSteps`, not the removal saga's stages.

**Services**
- No pagination/total/filter/streams for swarm services or tasks; upstream `cluster.streamServices/streamTasks/streamNodeResources` exists but is not exposed.
- `FleetSwarmTask` lacks `containerId` and health (`fleet.ts:562-575`), so task→container/health links are impossible; `FleetSwarmService` lacks `platformServiceId`, prior-spec availability, placement and action flags.
- `fleet.swarmService` eagerly embeds logs from the single runtime tier, max five tasks, with no per-task unread attribution; add a service-scoped log endpoint.
- The service route is keyed by mutable name, while mutations use ids; add a by-id read.
- No restart/force-update procedure; scale max is 1000 in contract vs 100 in UI.

**Node detail**
- `cluster.getNodeResources` exists upstream but is not exposed, so node detail has no containers/images/networks/volumes tabs.
- Actions ignore `reachableManagers`/`majority`/`tolerated`/`state` that the contract already returns.
- No per-node task pagination/stream despite upstream support.

**Admissions / membership**
- Admission contract omits requester/reviewer identity and pagination; the BFF drops `requesterUserId`/`reviewedByUserId` returned upstream.
- No cancel API even though upstream accepts `cancelled`; the BFF exposes only approved/rejected, so the UI's cancelled filter is dead.
- Resolution does not validate node state/capacity and does not allocate; approval is only a pointer.
- Guest TTL types conflict (1h agent vs 24h fleet/BFF/UI).
- Membership `scope`/`isSelf`/`observedAt` are returned but unused; no node selector despite a `nodeIds` input.
- Join-token ledger is in-memory, so a BFF restart forgets issued tokens (disclosed in the UI).

**Provisioning**
- `CloudServerView` has no node id, so provisioned servers cannot link to nodes; no agent-join status.
- Reconcile `failures[]` is reduced to a count in the toast.
- No adoption/cleanup path for labeled provider machines whose local row lost `providerServerId`.
- Account deletion has no archive/purge path for historical server rows.

**Activity / cleanup**
- `FleetActivityItem`/`FleetEngineEvent` have no `nodeId`, so neither is fleet-wide; `FleetActivityItem` lacks typed resource references, so rows cannot deep-link.
- `activityStream` accepts only `status`/`source`, no category/action filter, so Events cannot reuse it without client-side filtering.
- Cleanup history has no cursor/offset; status has no `nextCheckAt`/`lastEvaluatedAt`.
- Manual image prune / volume remove are not recorded in cleanup's ledger.

**Security review**
- Runtime `docker.containers.logs.list` and `processes.list` do not run the `ContainerTenancy` check that inspect/files/terminal use (`docker.controller.ts:151-178` vs `:74-91`). Confirm whether this is intentional before exposing them more widely.
- `entity.inspect` converts failures to `container:null` and scans only the first 500 containers, so a busy node can look like a deleted container.

---

## 6. Consistency observations

- **Shell:** all 16 route directories have `loading.tsx` + `error.tsx` using the shared `RouteLoading`/`RouteError` (labels drift: `admissions/loading.tsx` says "Loading join requests"). All pages use `PageFrame`/`PageHeader`; `FleetTabs` is present on all 13 top-level pages and on service detail, but not on node detail or container detail.
- **URL state:** overview, activity, admissions, containers, events, images, membership (tokens), networks, nodes, services and volumes use `useUrlState`; cleanup, mesh and provision use local state, so they cannot be linked or restored.
- **Refresh:** most pages have a Refresh button, but Images and Volumes do not; Networks lacks pagination; Images/Volumes lack sort.
- **Failed refetch:** overview, activity, events, containers, images, volumes, node detail and services show errors only when `!data`, so a failed Refresh silently leaves stale rows. Cleanup is the exception with honest "last successful read" banners.
- **Empty vs unread:** provision is the worst case (failed reads render as empty), but the same pattern exists wherever an `EmptyState` follows a `NotChecked` source without branching.
- **Links:** rows rarely link onward. Missing: container → service/node, image → containers, volume → containers, network attachment → container, task → node/service, provisioned server → node, admission → node, activity → resource. The Nodes tab is inactive on `/fleet/nodes/[nodeId]` because `/fleet` is matched exactly.
- **Labels:** "Fleet" often means one node's engine; "this node" is untrue on three pages; "Membership" mixes mesh membership and access; "Admissions" collides with guest admissions; "Services" collides with the platform service object.

---

## 7. What genuinely works

- Cleanup is the model for destructive UI: policy, dry-run, scheduler, per-scope results, history, stale banners, and a server-side scope check.
- Container detail is real and useful: live metrics, real files, a real PTY, processes, logs.
- The contract convention `notChecked` (a failed source is named and left empty, never `0`) is excellent where honored; node detail, cleanup and provision mostly honor it.
- Networks correctly refuses an operation the runtime cannot support, with a reason, instead of faking a create.
- Admission resolution uses a conditional `UPDATE ... WHERE status='pending'`, so concurrent reviewers cannot overwrite each other.
- Provision encrypts provider tokens and verifies ownership labels before destroy.

---

## 8. Unverified

- Whether a production deployment actually runs a multi-node mesh with same-named volumes, so the P0 is a verified code path but not an observed incident. It is reachable by default in any multi-node fleet.
- Whether the fleet and runtime tiers are guaranteed colocated; the volume read/write split becomes dangerous where they are not.
- End-to-end SSE transport and reconnect behavior in a running deployment.
- Completeness/quality of upstream `cluster.getNodeResources` (only its contract was read).
- Whether `logs`/`processes` intentionally omit tenancy (security design vs oversight).
- Whether a scheduled cleanup run updates `status.lastRun` promptly, and whether an admin/operator account is common enough for the membership 403 to be routine.
- Responsive/mobile and keyboard behavior was inferred from classes, not exercised.
- No page-level unit or e2e tests were found for these routes (the e2e packages contain no `fleet` references), so 403/stale/error behavior is inferred from components and services.
- All findings are static HEAD analysis; no app, build or test run was performed.
