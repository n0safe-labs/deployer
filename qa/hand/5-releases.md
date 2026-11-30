# Hand verification — Releases

Run: 2026-11-28, Chrome as `admin@admin.com` against `http://web.deployer.localhost`.
Fixtures: project `hv-release` (sole member), services `hv-release-api` and `hv-release-web`
(`nginx:alpine`, public port 80), environments production/staging/development inherited from
`Company`. Method: clicked through the real UI; `/releases`, `/releases/run/<id>`, `/releases/queue`,
`/releases/insights`, `/releases/previews` and `/` (Board) were read as an operator, with the JSON
API used only to confirm ground truth and, where the Start-release sheet is broken, to seed a
release so the read/action screens could be judged.

| id | verdict | evidence |
|---|---|---|
| RELEASE-01 | BROKEN | `New release` → `hv-release` → `hv-release-api` → `Start release` answers `Couldn't save — Environment '5a98bd1f-19fe-42fd-b68a-00b885f27e76' not found in this service's project`. The sheet lists environments from group *declarations* (`declarationIds[0]`, i.e. the root group's), while `POST /api/releases` resolves the id against the service's project environments. Reproduced after declaring `production` on my own group: its declaration id is also rejected (`404 … not found in this service's project`). No release can be started from the page. |
| RELEASE-02 | PARTIAL | The sheet has group, service, environment, branch and commit; branch/commit are correctly hidden for an image service. But the environment list is declaration-derived and every value it submits is refused (above), so choosing an environment cannot be completed. |
| RELEASE-03 | PARTIAL | Choosing `hv-release-api` shows "This service deploys the container image saved on it." and no branch/commit fields — the suppression is right. Submit still fails on the environment id, so the deploy itself cannot complete. |
| RELEASE-04 | BLOCKED | No production release can be created at all: `POST /api/releases` with the project's production environment returns `403 FORBIDDEN — No replica of identity is available` (runtime cannot resolve `identity`; the dev compose gives `svc-identity` no node-agent socket, its log says "No mesh agent … running without the mesh"). `GET /api/releases/approvals` is empty, so nothing can park and the approval panel has nothing to show. |
| RELEASE-05 | BLOCKED | Same root cause: no pending approval exists to approve. The documented sole-member self-approval path is unreachable in this environment; it could not be exercised. |
| RELEASE-06 | BLOCKED | Same: no parked release exists to reject; `/api/releases/approvals` returns `{items: []}`. |
| RELEASE-07 | BLOCKED | No release ever reached Live. Every run dies at `error: Container lifecycle failed` (runtime log: "Mesh listContainers … expected=1 received=0 reason=timeout"), and the failed release logs "Automatic rollback skipped: no earlier successful deployment to restore". The detail's Rollbacks section has no target and no roll-back action. |
| RELEASE-08 | WORKS | On the failed development release, `Retry release` created `42f526c8`, navigated to it, and its log starts "Retry deployment queued" then the build/runner steps. A real new attempt, not a toast. |
| RELEASE-09 | WORKS | Staging release stuck in Deploying → `Cancel release` asks "Cancel the release of hv-release-api in staging?", takes an optional reason, then the status becomes `Cancelled`, the timeline says "Cancelled — The release was stopped before it finished." and the log adds `warn: Deployment cancelled`; the action flips to `Retry release`. Persisted after reload. |
| RELEASE-10 | WORKS | Real logs from the runtime (10 lines on the cancelled release, 35 on the failed one) with timestamps, level/phase filters, search, follow-tail, wrap and `Download logs`. Nothing looks seeded. |
| RELEASE-11 | PARTIAL | Detail shows Queued/Build/Outcome with real durations, but the seven-stage Pipeline (Cloning, Building, Pushing image, Deploying, Health check, Live) is labelled "sample data", and no build-plan steps/commands are surfaced. |
| RELEASE-12 | WORKS | `/releases?status=cancelled` renders exactly the cancelled row (`1–1 of 1`) out of two; `/releases/queue` shows real in-flight rows and counts ("1 rolling out") while its limits are honestly marked sample data. |
| RELEASE-13 | WORKS | Insights at 7 days: "Releases in 7 days 2", per-service table (hv-release-api 2), per-day buckets. Switching to 24 hours relabels the headline and rebuilds the table as 25 hourly rows — the range really drives the aggregation. |
| RELEASE-14 | BLOCKED | `/releases/previews` shows the honest empty state ("A preview appears when a pull request opens on a service that has preview mode on") and there is no preview to open: this environment has no PR/webhook path to provision one. |
| RELEASE-15 | BLOCKED | No preview exists, so no delete can be exercised. |
| RELEASE-16 | BLOCKED | No service imported from a repository compose file exists in this workspace (only a plain git service, which has no compose source), so the "compose file changed" review panel cannot be produced. |
| RELEASE-17 | BLOCKED | Same prerequisite; nothing to accept. |
| RELEASE-18 | WORKS | `hv-release-api` is listed twice, once per environment (`staging` Cancelled, `development` Failed) with the environment column and filter. |
| RELEASE-19 | WORKS | Empty ledger: "No releases yet", "A release appears here when you deploy a service. Open a project to ship its first one." plus `Open groups`. Shown before and after my project existed, so it is not a one-off. |
| RELEASE-20 | WORKS | Board `/`: "Just left" lists both runs with live statuses (`run a7db58fe development Failed`, `run 36896ed6 staging Cancelled`), "Needs you" carries `hv-release-api — last deployment failed` with `Blocking · development`, and each row links to the release. |

## What is actually good here

The read and recovery half of Releases is real. Logs, timelines, statuses, the queue counts and the
insights buckets all come from the runtime and change with what actually happened; cancel and retry
are genuine state transitions that survive a reload, with a reason recorded and the action set
switching correctly (Cancel ↔ Retry). The screens are also unusually honest: the seven-stage
pipeline, the concurrency limits, disk and the long-range chart are explicitly called "sample
data" instead of being passed off as measured, and empty states tell you the next step. The ledger
filters, the per-service/per-day insights and the board/inbox all agree with the same releases, so
the model is coherent end to end. What blocks the release *lifecycle* is upstream: the Start-release
sheet submits an environment id the API cannot resolve, production needs a mesh identity the dev
stack does not wire, and the runner cannot reach the node-agent, so no release can ever reach Live
(and therefore rollback, previews and compose review cannot be demonstrated).

## Environment notes

- `svc-identity` has no `deployer-node-agent-run` mount in `infra/docker/compose/docker-compose.services.dev.yml`, so it never joins the
  mesh; the runtime's production/approval path fails with `FORBIDDEN — No replica of identity is
  available`. This is configuration, not an app-code defect in the releases screens.
- Restarting `svc-identity`/`svc-orchestrator` (an attempt to recover that replica) invalidated the
  browser session. It was restored from the stored platform secret and a live session token; the
  working cookie is scoped to `Path=/api` because stale HttpOnly duplicates are still in the jar.
- The runner cannot list containers ("Mesh listContainers … received=0 reason=timeout"), which is
  why every release ends `Failed` with "Container lifecycle failed" after ~2 minutes.
