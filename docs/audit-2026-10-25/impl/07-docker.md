# 07 — Docker / node engine

## Done

- Create-container CTA removed from Containers: the toolbar button is now disabled with
  "Not available from the dashboard yet"; empty state offers "Refresh list" — `containers/containers-view.tsx`,
  `containers/_components/containers-toolbar.tsx` — no `onCreate`, no `Container … created` toast.
- Create-container flow deleted (unreachable, no API): modal + 14 stage/hook files removed —
  `_components/docker-create-container-modal.tsx`, `_components/create-container-modal/*` — kept
  `container-form.model.ts`, `container-form.model.test.ts`, `container-form.validation.ts`.
- Image pull/tag/push/export/remove removed, incl. `queueImageOp`, the remove confirmation and the
  synthetic `10 → 35 → 100 %` pull progress (deleted with `use-pull-scan-flow.ts`) —
  `_components/docker-image-detail-modal.tsx`, `_components/image-detail-modal/image-detail-actions.tsx`,
  `images/images-view.tsx`, `images/_components/images-toolbar.tsx`, `images/columns.tsx` — only
  inspect + rescan/scan actions remain; `_components/image-detail-modal` untouched otherwise.
- Pre-emptive "Refreshing image inventory" toast removed — `images/images-view.tsx` — button already
  flips to `isRefreshing`; errors still render through `DockerEngineError`.
- Section tabs: Overview matches exactly, siblings prefix-match — `_components/docker-section-tabs.tsx` —
  `exact: true` on Overview only, so one `aria-current="page"` per route.
- Volume `Files` tab and its `Browse` entry removed — `_components/docker-volume-detail-modal.tsx`,
  `volumes/_components/volumes-table.tsx` — volume entity never carries files.
- Logs `events`/`all` source removed; container output only — `logs/_hooks/use-logs-lines.ts`,
  `logs/_components/logs-toolbar.tsx`, `logs/_components/logs-workspace.tsx`, `logs/layout.tsx`;
  `logs/_hooks/use-runtime-event-logs.ts` deleted (no other importer).
- Image URL `page`/`pageSize` state removed; sortBy/sortDirection/defaultSort untouched —
  `images/images-view.tsx`.
- Dialog overrides `85vh`/`96vw` → `85dvh`/`96dvw` — container, image, network, volume detail modals.
- Overview orientation paragraph removed — `docker-view.tsx` — description stays in the page header.

## Skipped

- None. No route, contract or API changes.

## Risks

- Type-check is central: the deleted create-container flow files were the only importers of
  `use-container-form.ts` / `form-primitives.tsx`; `container-form.model` + validation still compile alone.
- Container detail and logs buffers now have no runtime-event rows; the `source: 'runtime'` type and its
  display branches remain as dead code to keep this diff minimal (remove when the projection is next touched).
- `docker.states.test.tsx` empty-state action regexes changed to `/refresh/i` for containers and images.
