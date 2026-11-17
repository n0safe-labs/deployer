# 17 — Deployments (wave 1)

## Done
- Details is addressable — `deployments-table.tsx` builds the service URL with `?deploymentId=<id>`; `service/.../deployments-view.tsx` reads it with Next's read-only `useSearchParams` and selects it. With an id present there is no `rows[0]` fallback; an id outside the loaded 100 is fetched with `findById` and rejected if it belongs to another service.
- Row selection updates the URL with `router.replace` (preserves `env` and other params); the service table's View/Shown button now calls the same path.
- Cancel / Retry / Rollback actions — `deployments-table.tsx` renders Cancel for in-progress, Retry for failed and Roll back for a success with a safe target; `deployments-view.tsx` confirms Cancel/Rollback, names the service, environment and target run, and only toasts from `onSuccess` (errors go to `onError`).
- Detail actions — `deployment-detail.tsx` adds Retry for a failed run, keeps Cancel, and its rollback dialog names the target environment and start time.
- Rollback safety (S1) — `projects/_utils/rollback.ts` now requires the same service, the same non-empty environment and an older `createdAt`; a missing environment returns `null` rather than guessing. `__tests__/rollback.test.ts` covers the cross-environment and missing-environment cases.
- Window copy — the runs card says "Showing N matching of the first 100 runs — older runs are not loaded" when the 100-run window is full.
- Time formatting — deployment timestamps use `formatDateTime` from `lib/format/date` (table sr-only value, detail hint, rollback target time).

## Skipped
- Infinite paging / server-side filters (09-03) — needs `useInfiniteQuery` and a larger table change; not in this task's minimal scope.
- Post-refetch status polling (09-04) — separate behaviour change; cache/query keys left untouched.
- Row-level project permission gates for global lists — needs a batch project-permission lookup; noted in proposal 42.
- Project deployments view (`projects/[projectId]/deployments/**`) still toasts after `await mutateAsync`; it is outside this task's owned paths and already behaves success-only. No route, API or contract changes.
- `route.info.ts` untouched, as required; the `deploymentId` query is appended to the generated route URL instead of widening the route search schema.

## Risks
- The service deployments view and its detail component are outside the literal owned path list but are required to make items 1 and 3 observable; a reviewer should check them against the concurrent service-header slice (task 13).
- `resolveRollbackTarget` now returns `null` for legacy rows with no environment, disabling Roll back there by design (fail safe).
- Rollback targets are resolved from the loaded window plus the explicitly fetched run; a target older than both is still unreachable until paging lands.
