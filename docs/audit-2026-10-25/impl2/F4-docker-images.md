# F4 — Docker images (real prune, honest absence)

## Paths created
- `apps/web/src/app/dashboard/docker/images/_components/prune-images-dialog.tsx`
  — preview (what / how many / bytes), confirm, inline error, single-target only.

## Paths changed
- `apps/web/src/domains/docker/endpoints.ts` — `images.prune` → `orpc.cluster.pruneImages`.
  No `docker.images.prune` procedure exists; `cluster.pruneImages` (CLUSTER-057) calls the
  same `Images.prune` engine op on this node's engine and returns `reclaimedBytes`/`deleted`.
- `apps/web/src/domains/docker/hooks.ts` — `useDockerPruneImages({ onSuccess })`.
- `apps/web/src/app/dashboard/docker/images/images-view.tsx` — prune candidates
  (`image.tag === null` = dangling) + byte ceiling, toolbar action, `Prunable` stat,
  toast fired only from the mutation `onSuccess` with the server's bytes, then refetch.
  Deleted the "removing and pruning is not available" footer paragraph (D-14).
- `apps/web/src/app/dashboard/docker/images/_components/images-toolbar.tsx` — `Prune (N)` button.

## Rules honoured
- Prune: preview count + bytes before confirming; success copy uses
  `result.reclaimedBytes` ("Nothing to reclaim" when 0), never a client estimate.
- >5 candidates: the dialog requires typing the count before the confirm enables.
- Errors render inline in the dialog; pending disables Cancel and the confirm.
- Scan (security scan session) and inspect (stream + `usedByContainerIds`) untouched.

## Not done — missing contracts (left absent, not disabled)
- **Remove image**: no `docker.images.remove` procedure (the engine's
  `Images.remove` exists; `packages/docker/src/engine/images/images.ts:160`).
  So the "used by containers → force checkbox → Remove anyway" rule has no surface yet.
  The inspect payload already carries `usedByContainerIds`, so the wiring is one
  contract away.
- **Pull image**: no `docker.images.pull` procedure, so no progress panel
  (`packages/docker/src/engine/images/progress.ts` reports lines but nothing exposes
  them over HTTP).
- Prune `all=true` is not offered: the client cannot count non-dangling unused images
  honestly, and the engine list is `all:false`. Only dangling prune is wired.

## Coordinator
- No route, redirect or cross-area link changes; `dr:build` not needed for this area.
- `_components/docker-section-header.tsx:39` still says removing an image frees disk
  space; no remove action exists yet. Suggest rewording or leaving until the contract lands.
- Follow-up contracts (owner: runtime contract task): `images.remove`, `images.pull`
  (+ streamed progress), plus `image:write` / `image:prune` capabilities.
