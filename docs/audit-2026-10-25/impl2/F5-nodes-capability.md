# F5 — Nodes capability (capacity forecast, labels, join tokens)

## Created

- `apps/web/src/app/dashboard/nodes/_utils/capacity.ts` — `capacityForecast`
  (`ceiling − reserved − largest allocation`), `formatCpu`, `formatMemory`.
- `apps/web/src/app/dashboard/nodes/_utils/capacity.test.ts` — 4 cases
  (subtraction, no allocations, one ceiling dimension null, over-allocation).
- `apps/web/src/app/dashboard/nodes/[nodeId]/_components/node-capacity-tab.tsx` —
  ceiling editor (`useSetFleetServerCapacity`), static "What still fits" card,
  allocation table, loading/error/empty states.

## Edited

- `[nodeId]/_models/node-tab.ts` — `capacity` tab in the enum; URL validation and
  its test cover it automatically.
- `[nodeId]/node-detail-view.tsx` — `NodeDetail` gains ceiling + allocation
  summary from `listServers`; Capacity trigger/content; `canManage` from
  `useIsPlatformAdmin`, passed to the config tab.
- `[nodeId]/_components/node-overview-tab.tsx` — `NodeDetail` fields, local
  `formatMemory` moved to `_utils/capacity`, stale "Nodes → Capacity" prose fixed.
- `[nodeId]/_components/node-config-tab.tsx` — labels editor gated: disabled
  textarea + save with the reason; labels stay readable for non-admins.
- `_components/nodes-table.tsx` — new "Capacity" column (`reserved / ceiling`,
  "no ceiling" when unset); `NodeRow` gains `ceiling` and `reserved`.
- `nodes-view.tsx` — Add node is rendered disabled with the reason instead of
  hidden; one `useFleetAllocations` read feeds the footer line
  ("Static forecast", narrowest headroom, nodes without ceiling/allocation, and
  an honest fallback when the list cannot be read).
- `_components/join-tokens-list.tsx` — active/total count, retry on read error,
  `aria-busy` on read, aria-label + pending title on revoke.
- `_components/add-node-dialog.tsx` — the token list is labelled as issued by
  this API process, with the restart limitation stated (it was called "from this
  node", which is false).

## Decisions / could not do

- "Largest footprint" = largest single row in `listAllocations` for that node.
  There is no per-service CPU/memory request on the service contract, so no
  smaller number was invented.
- Live forecast (usage-based) needs `GET /nodes/{id}/metrics?range=`, which does
  not exist; the snapshot `metrics` field is not divided by anything.
- Token scope and durable token ledger remain as C6 left them: TTL only, and the
  list is per API process. Wording now says so instead of implying persistence.

## Coordinator

1. Run `bun lint` / `type-check` / `test` for `@deployer/web`.
2. No `dr:build` and no redirects: no route file was added or removed (the tab is
   `?tab=capacity` on the existing `[nodeId]` route).
