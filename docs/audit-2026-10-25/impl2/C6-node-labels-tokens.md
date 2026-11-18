# C6 — Node labels + join tokens

## What changed

**Contracts** (`packages/contracts/fleet/modules/`)
- `cluster/index.ts`: `clusterNodeLabelsPatchSchema` (`Record<string, string | null>`) and
  `ClusterNodeLabelsPatch`; `clusterUpdateNodeContract` body gains `labels` (PATCH: value writes,
  `null` removes, omitted untouched). `platformRole` / `ingress` unchanged.
- `mesh/index.ts`: `MeshJoinToken` (`id`, `issuedAt`, `expiresAt`, `status: active|expired|revoked`),
  `meshListJoinTokensContract` (`GET /mesh/enrollment/tokens`),
  `meshRevokeJoinTokenContract` (`DELETE /mesh/enrollment/tokens/{id}`). `issueJoinToken` untouched.

**API** (`apps/api/tier/fleet/src/modules/`)
- `cluster/services/cluster.service.ts`: `updateNodeLabels` takes `labels` and applies
  `applyLabelPatch()` on top of the engine's current labels (role/ingress first, so reserved keys keep
  their own controls). Response still comes from the engine re-read.
- `cluster/controllers/cluster.controller.ts`: forwards `input.body.labels`.
- `mesh-view/mesh-view.service.ts`: in-memory ledger of tokens this process issued (the agent revokes
  by value and has no listing). `listJoinTokens` prunes 1 h after expiry, newest first; issue records
  an `id`; `revokeJoinToken(id)` calls `roster.revoke` on the agent and flips the entry. Unknown id →
  `revoked: false`, no error. No `scope`: the adapter has TTL only.
- `mesh-view/mesh-view.controller.ts`: both procedures, `Cluster.can('join-token:reveal')` (same gate
  as issuing).

**Web** (`apps/web/src/`)
- `domains/mesh/endpoints.ts` + `hooks.ts`: `useMeshJoinTokens` (30 s poll for expiry), `useRevokeMeshJoinToken`;
  `useCreateMeshJoinToken` now invalidates the list.
- `domains/mesh/invalidations.ts`: issue/revoke → `keys.listJoinTokens()`.
- `app/dashboard/nodes/[nodeId]/_components/node-config-tab.tsx`: labels editor (`key=value` textarea,
  diff → PATCH, reserved labels hidden), wired from `node-detail-view.tsx` via `NodeDetail.labels`.
- `app/dashboard/nodes/_components/join-tokens-list.tsx` (new): id, status/countdown, revoke. Rendered
  in `add-node-dialog.tsx` for admins; the stale "revoking is not exposed" sentence is replaced.

## Deleted / moved

Nothing deleted or moved.

## Could not do

- Token **scope**: `NodeDoorJoinToken` / `roster.token` carry only `ttlMs`; no scoped tokens exist, so
  none was invented (no fake enforcement in the contract).
- Token list is per-process: a token issued before an API restart, or from another node, is not listed
  and cannot be revoked by id. Persisting the ledger needs a table + migration (not in this scope).

## Coordinator must fix

1. `python3 scripts/gen-bff-delegation.py` — the BFF `mesh.delegation.ts` does not implement
   `listJoinTokens` / `revokeJoinToken` yet (regenerate; do not hand-edit).
2. `bun run web -- dr:build` if the coordinator regenerates routes (no route files were added here).
