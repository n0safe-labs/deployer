# 08 — Nodes (wave 1)

## Done

- Failed side reads are no longer facts — `nodes-view.tsx`: deleted the allocations
  StatStrip, so the unused `useFleetAllocations` read (and its `?? 0`) is gone; the
  Swarm read now yields `engineState: null` when `useClusterNodes` has no data and
  an inline “Engine shows Unavailable” line with Retry (`refetch`).
- Node workspace — `node-detail-view.tsx`, `node-overview-tab.tsx`, `engine-badge.tsx`,
  `nodes-table.tsx`: `NodeEngineState | null` (null = read unavailable) renders
  “Unavailable”; the Allocation card separates `undefined` (unavailable + Retry) from
  an empty list, so a failed read no longer says “No allocation for this node”.
- Fabricated fleet map deleted — removed `_components/fleet-topology-panel.tsx` and
  `_components/fleet-latency-map.tsx`, the “Live topology” section and `usePush` in
  `nodes-view.tsx`; dropped the “node positions and link latency” lead in
  `diagnostics/diagnostics-view.tsx`.
- `NodesNav` mounted — `nodes/layout.tsx` (Overview / Capacity & admissions with the
  pending-approvals badge / Diagnostics). Routes untouched; the component still hides
  itself on `/nodes/[nodeId]`.
- Top `StatStrip` removed on the nodes list and the node overview (counts remain in the
  filter chips and the Presence/Engine rows). Overview keeps its Presence badge in the
  page header.
- Offline banner corrected — `nodes-view.tsx`: no longer says removal needs an API that
  does not exist; it now states the real stale/offline split (5 min–24 h vs >24 h,
  revoked or never reported) using the same thresholds as `node-presence.ts`.
- `stale` added to the presence filter (`'all' | 'online' | 'stale' | 'offline'`), with a
  per-filter count map; `this-node` still counts as online.

## Skipped

- `nodes/page.tsx` still prefetches `fleetEndpoints.listAllocations` even though the list
  no longer reads allocations — page/route files are off-limits this wave; the prefetch
  is harmless, delete it when routes are unlocked.
- Lifecycle actions (drain/activate/pause/remove, N-05) — only the false banner sentence
  was in scope; `apps/web/src/domains/cluster/endpoints.ts` is outside `nodes/**`.
- N-03 (swarm-id vs platform-id query keys), N-06/N-07 (one status model), N-09/N-10
  (allocation/admission editors) — not this task.

## Risks

- `NodesNav` mounts on every `/nodes*` page, including `[nodeId]`, where it returns
  null but its `useFleetAdmissionRequests` query still runs (cached by TanStack). Verify
  no extra request on the node workspace.
- On first client paint the Swarm read can still be pending, so Engine cells read
  “Unavailable” briefly (honest, but a visible change from “Unknown”).
- Reviewer: `engineState === null` now means “inventory unavailable”; per-node
  `'unknown'` (not in the swarm yet) is unchanged and still expected by
  `node-engine-state.test.ts`.
