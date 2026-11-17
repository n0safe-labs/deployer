# F7 — deployments & activity (web, run detail)

The run detail lives on the one list route, keyed by `?deploymentId=<id>`; the
service `deployments` route was cut by R2 and `deploymentDetailsHref` already
pointed there.

## Created
- `_components/deployment-run-panel.tsx` — mounts only when the URL names a run:
  fetches it by id (`findById`), its previous success, and owns the detail's
  cancel/retry/rollback/deploy-again mutations + dialogs.
- `_components/deployment-run-detail.tsx` — header (status, environment, service
  link or "Service unavailable"), run id, actor, source (branch/SHA/image),
  started/duration, Cancel · Retry · Rollback · Deploy this source again,
  timeline, compare, output; loading/not-found/error handled by the view.
- `_components/deployment-timeline.tsx` — queued (`createdAt`), build/deploy only
  when their start timestamp exists, then terminal status +
  `errorMessage`/`progress.overallPercent`. No invented steps.
- `_utils/deployment-run.ts` — `commitUrl` (https + github.com/gitlab.com + 7–40
  hex SHA, never a guessed host), `deployAgainSource` (github/gitlab with repo URL
  and branch or usable SHA; upload, `git`, custom refuse with a reason),
  `deploymentTimeline`, `compareRuns`.
- `_utils/deployment-run.test.ts` — allowlist, refuse cases, recorded-step
  timeline, comparison.

## Changed
- `deployments-view.tsx` — selection is the URL (`useSearchParams`), never
  `rows[0]`; an id outside the 100-row window is fetched with `deployment.findById`
  and labelled, never replaced by the newest; search label "Search loaded runs…".
- `domains/deployment/hooks.ts` — exported `isDeploymentId`; added
  `useServiceEnvironmentSuccesses(serviceId, environment)` (list filtered
  server-side by service + environment + status=success, limit 100). The previous
  success feeds compare and rollback through the existing
  `previousSuccessfulDeployment` / `resolveRollbackTarget` helpers, so both keep
  same-service + same-environment + older `createdAt`.

## Not done
- List paging ("Load older") and the keyset cursor stay with the coordinator's
  contract work; the list still states its 100-row window.
- No rollback-history, containers or watch surface in the detail (out of scope).
- The detail is a full-width card above the list, not the desktop side pane.

## Coordinator must fix
1. `dr:build` (no `route.info` change; `deploymentId` was already in the search).
2. Deploy-again sends `environment` (the recorded enum). If `P01` moves the
   trigger to `environmentId`, this call needs the project-environment lookup.
3. `deployment-run-detail.tsx` imports `DeploymentLogsViewer` from
   `services/[serviceId]/logs/_components/`; update the import if S8-17 moves it.
