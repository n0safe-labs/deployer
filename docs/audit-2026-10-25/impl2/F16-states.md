# F16 — states & resilience (project/service route boundaries)

## Changed

- `apps/web/src/app/dashboard/projects/[projectId]/loading.tsx` — body replaced by
  `export { ProjectDetailContentSkeleton as default }`. Was a byte-identical copy of
  `_components/project-detail-skeleton.tsx` (S-08).
- `apps/web/src/app/dashboard/projects/[projectId]/services/[serviceId]/loading.tsx` —
  same re-export for `ServiceDetailContentSkeleton` (S-08).
- `apps/web/src/app/dashboard/projects/[projectId]/_components/project-detail-skeleton.tsx` —
  extracted `ProjectDetailContentSkeleton` (content block only); `ProjectDetailSkeleton`
  composes it after the header bones. One source per route family, layout output unchanged.
- `apps/web/src/app/dashboard/projects/[projectId]/services/[serviceId]/_components/service-detail-skeleton.tsx` —
  same split, `ServiceDetailContentSkeleton`.
- `apps/web/src/app/dashboard/projects/[projectId]/error.tsx` — scope `"This project"`
  → `"This section"`; still `RouteError` (S-15).
- `apps/web/src/app/dashboard/projects/[projectId]/services/[serviceId]/error.tsx` —
  scope `"This service"` → `"This section"` (S-15).

## Why the loading bodies are body-only

Both `loading.tsx` render as children of a layout that already paints the real
header and section nav (`[projectId]/layout.tsx:34`,
`services/[serviceId]/layout.tsx:31`). The old copies painted header bones plus a
second tab strip under the real ones (S-03/S-08). The route fallback now reserves
only the content block (`h-96`); the layout's own Suspense fallback keeps the
header bones because it renders before any header exists.

## Not done

- `apps/web/src/app/setup/loading.tsx` does not exist on this branch — deleted in
  wave 1 (`docs/audit-2026-10-25/impl/04-setup.md:9`). No route-level fallback for
  `/setup`; S-10 needs the setup shell/step rail from `packages/ui`, outside F16.
- `dashboard/services/**` and `setup/**` have no `error.tsx`; they fall back to
  `dashboard/error.tsx` / `app/error.tsx`, both already `RouteError`.

## Coordinator

- No route changes; no `dr:build` needed.
- Shared `components/dashboard/Skeletons.tsx` (`PageSkeleton` → `ContentSkeleton`)
  and `PageFrame` hardening remain untouched (other tasks).
