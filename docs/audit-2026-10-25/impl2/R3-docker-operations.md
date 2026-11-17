# R3 — Docker storage + Operations

## Deleted

- `docker/{networks,volumes}/{layout,page,route.info}.tsx` (lists preserved, see moves).
- `docker/shell/**` — route, layout, `shell-view.tsx`, `_components/shell-session.tsx`.
- `settings/approvals/{page,route.info}.ts`, `settings/maintenance/**`,
  `settings/notifications/{page,route.info}.ts` (views moved, see below).

## Created / moved (git mv)

- `docker/storage/{page,layout,route.info,storage-view}.tsx` — `?kind=networks|volumes`,
  prefetches both lists, the kind switch writes the URL.
- `docker/{networks,volumes}/{*-view.tsx,_components/*-table.tsx,_utils/*{,.test}.ts}` →
  `docker/storage/` (same depth, relative imports untouched).
- `settings/audit/**` → `operations/audit/**`, view preserved (eyebrow → `Operations`);
  route `AuthDashboardOperationsAudit`.
- `settings/approvals/approvals-view.tsx` → `operations/approvals-view.tsx`;
  `operations/page.tsx` + `route.info.ts` (`AuthDashboardOperations`) is inbox v1: prefetches
  the pending approvals, accepts `?type=` (redirect target) and renders them.
- `settings/notifications/notifications-view.tsx` + `_components` → `operations/delivery/*`;
  `operations/delivery/{page,route.info}.tsx` (`AuthDashboardOperationsDelivery`) — same
  channel grid, same notification API, no new endpoint.

## Links updated (in area)

- `docker/_components/docker-section-{tabs,header}.tsx`: Networks, Volumes and Shell collapse
  to one `Storage` entry.
- `docker/logs/_components/logs-workspace.tsx`: "Shell" related-link dropped (exec stays in
  the container detail modal). `docker/docker.states.test.tsx`: `./storage/*`, shell case gone.

## Outside my globs

- `settings/notifications` was an orphan route (no nav, no settings-area entry) holding the real
  push-channel surface; moved to `operations/delivery` because that page needs it — revert if
  the settings owner handles it too. `components/push-notifications/PushNotificationSettings.tsx`
  stays unused: the service worker is deleted, so it could only report fake delivery.

## Coordinator must fix

- `dr:build` for `AuthDashboardDockerStorage`, `AuthDashboardOperations`,
  `AuthDashboardOperationsAudit`, `AuthDashboardOperationsDelivery`.
- 308s: docker `{networks,volumes}` → `/docker/storage?kind=…` and `shell` → `/docker`
  (already in `WithLegacyRedirects.ts`); settings `approvals` → `/operations?type=approval`,
  `audit` → `/operations/audit`, `maintenance` → `/docker/storage`,
  `notifications` → `/operations/delivery`.
- Cross-area links: `components/dashboard/navigation.ts`, `settings/_hooks/use-settings-areas.ts`
  (drop `maintenance`), `domains/approvals/.../awaiting-approval-banner.tsx` → `/operations`;
  `domains/notifications/.../notification-inbox.tsx` is unmounted with a dead link — delete it,
  the bell belongs to the shell. Orphans: `settings/_utils/maintenance.{ts,test.ts}`.
