# 25 — Cluster

## Done
- Quorum/health summary — `apps/web/src/app/dashboard/cluster/cluster-view.tsx`, `_components/cluster-summary.tsx` — the page now mounts the existing `ClusterSummary` instead of the hand-rolled strip. The manager hint reads `reachable/total managers, N down → M failures tolerated`, with remaining tolerance computed from the current reachable set (`reachable - majority`), and still appends `QUORUM LOST`.
- Duplicate `MeshPulse` mount removed — `cluster-view.tsx` — the fleet pulse now has one owner (dashboard) and task 28 owns the component.
- Duplicate swarm feed replaced by a link — `cluster-view.tsx`, deleted `_components/swarm-event-feed-panel.tsx` — the panel was a read-only copy of Docker → Activity, which already owns the swarm filter, event history and task-error enrichment. The replacement links to `AuthDashboardDockerActivity()?kind=swarm` (no new route).
- Node lifecycle actions wired — `domains/cluster/endpoints.ts`, `domains/cluster/hooks.ts`, `_components/cluster-nodes-table.tsx`, `_utils/node-change-guard.ts`, `_components/confirm-node-change-dialog.tsx` — drain/activate/pause/promote/demote contracts now have an endpoint, `useUpdateClusterNodeLifecycle`, and a row actions menu. Every action opens a consequence dialog naming the node and the tasks assigned to it (drain = rescheduled, pause = stay put, promote/demote = keep running); demote keeps the last-manager block. Non-destructive actions use the default button variant.
- Tests — `_utils/node-change-guard.test.ts` — added drain task naming, pause/no-move, last-manager block and 3→2 demotion checks.
- Master `suspect` — no edit needed — `components/dashboard/status.tsx` already maps `suspect` to `WARNING` ("Suspect"), so the amber warning already renders; that file belongs to task 01.

## Skipped
- `34-cluster-fleet.md` — not present in `docs/audit-2026-10-25/`; worked from `04-nodes-cluster.md` (N-05/N-11/N-12/N-17) and the task brief.
- Mutation cache invalidation — `domains/cluster/invalidations.ts` is outside the owned paths — lifecycle changes rely on the existing `streamNodes`/`streamMaster` SSE (documented in `hooks.ts`); role/ingress changes still use the existing invalidation entries.
- `removeNode` / `leaveSwarm` — contracts exist but the brief scoped the row actions to the five lifecycle verbs; left for a later task.
- `FleetWorkloadsPanel` service filter URL state (N-17) — outside this task's item 3 (only the duplicate event feed was in scope) and not in the owned paths.

## Risks
- Reviewer should confirm the lifecycle mutation's input shape (`{ params: { nodeId }, body: {} }`) matches the ORPC client typing for all five procedures; lint is non-type-aware.
- The row actions menu assumes `availability` (`active|pause|drain`) and `swarmRole` are current; if the stream lags, an action may be offered that the API rejects — the mutation surfaces the error via toast.
- The actions column adds an eighth column to an already wide table (N-18 responsive work is task 08).
