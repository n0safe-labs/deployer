# E04 integration — deployment depth

## Status + scope

- **Bundle:** E04 (deployment depth: node-step timeline + compare, deploy to a chosen environment, redeploy from source with its commit).
- **Worktree / branch:** `/Users/mathis/.local/share/opencode/worktree/dwave`, branch `dwave`.
- **Workers:** A (runtime + runtime contracts), B (BFF releases), C (dashboard releases). Manager wrote this document.
- **Commits:** none made by this bundle. Parts were folded into the primary's commits while the wave ran (`0ca9294d8` controller, `9d4b45720` depth/window barrel export, `c6d23ba74` depth contracts, `e64365dc8` D01 staged the BFF/ dashboard hunks, `220fe8ac4` carried the E04 service hunks). The remaining list is under _Commit plan_.
- **Migration slots 0218–0220:** **unused.** The timeline reads existing rows only; no table, column or index was added.

## Feature 1 — node-step timeline + compare

### What is real (recorded rows only)

One runtime contract file, one pure builder, one read path:

| Stage            | Proven by                                                                                                                         | Evidence string                                               |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `queued`         | `deployments.created_at` → first `deployment_jobs.started_at`, else `deployments.build_started_at`, else creation (terminal only) | `deployments.created_at`, `deployment_jobs.started_at`        |
| `built`          | `deployments.build_started_at/completed_at`, else the newest `build_attempts` row's `started_at/completed_at/duration_ms`         | `deployments.build_*`, `build_attempts.*`                     |
| `started`        | `deployments.deploy_started_at` → first log with `step='start'` (the runtime's "Container lifecycle create/start completed")      | `deployments.deploy_started_at`, `deployment_logs.step=start` |
| `health_checked` | last log with `step='readiness_gate'`; duration from that log's `metadata.durationMs` (or `metadata.duration`) when present       | `deployment_logs.step=readiness_gate`                         |
| `promoted`       | `environment_promotions` row whose `target_deployment_id` is this deployment; status rides in `detail`                            | `environment_promotions.target_deployment_id`                 |

`wallClockMs` = `created_at` → `deploy_completed_at ?? build_completed_at ?? updated_at (terminal only)`; `null` while non-terminal. `recordedStages` / `unrecordedStages` count the seven.

### What is honestly absent

| Stage           | Why                                                                                                                                                                                                        |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `source_pulled` | The checkout happens inside the build attempt; no pull/checkout timestamp is stored. The runtime's `checkout_resolved` log records request resolution at queue time, not the clone, so it is **not** used. |
| `scheduled`     | The scheduler persists no placement stamp; `deploy_started_at` is when the deploy phase began.                                                                                                             |

Both are emitted as `state: 'not_recorded'` with the reason in `detail`, empty `evidence`, null times and null duration. The screen never renders a zero or an estimate.

### Compare

`compareDeploymentTimelines(left, right)` refuses different services with `RuntimeInvalid` ("…belong to different services; only two attempts of the same service can be compared."). Per-stage `deltaMs = right − left` is `null` unless **both** sides recorded a duration; `wallClockDeltaMs` likewise. Stage state is `both_recorded | one_recorded | not_recorded`.

### Files / routes

- Runtime contracts: `packages/contracts/runtime/modules/deployment/depth.ts` (committed) — `deploymentTimelineSchema`, `deploymentTimelineComparisonSchema`, `deploymentTimelineContract` (`GET /deployments/:id/timeline`), `deploymentCompareContract` (`GET /deployments/:id/compare/:otherId`), `deploymentDepthRouter` (standalone router; deliberately **not** in the aggregate `deploymentContract`, which is at the declaration-size limit).
- Pure builder: `apps/api/tier/runtime/src/modules/deployment/services/deployment-timeline/deployment-timeline.ts` (+ spec).
- Service/controller: `DeploymentService.getDeploymentTimeline`, `compareDeploymentTimelines`; controller `@Implement` methods at `deployment.controller.ts` (reads assert read access on both ids).
- BFF: `releaseTimelineContract`, `releaseTimelineCompareContract` (`/releases/run/:id/timeline`, `/releases/run/:id/compare/:otherId`), service mapping `deploymentId → releaseId`, dashboard `NodeStepsPanel` + `CompareReleasesSheet`.

## Feature 2 — deploy to a chosen environment

- `deployment.trigger` already accepted `environmentId` (id wins over name) and resolved it against the service's project; the deployment row already stores `environment_id` + `environment` name. No contract change was needed.
- Added `resolveEnvironment` reading `environments.is_active`; `resolveDeploymentEnvironment` now refuses `isActive === false` with `RuntimeConflict`: `Environment '<name>' is paused; resume it in the project's environments before deploying.` Exists/belongs-to-project were already enforced by the project join + typed 404.
- `/releases` already requires `environmentId`; the console now lists **all** environments, paused ones disabled and labelled `— Paused`, auto-selects only when exactly one active environment exists, and distinguishes "all environments are paused" from "no environment" in the hint. Submit still requires a non-paused id; the server is the authority.
- **Degraded reading:** E03 owns pause semantics long-term. Today `environments.is_active === false` is the paused state; if E03 adds a distinct `paused_at`, extend the one predicate in `resolveDeploymentEnvironment` and the `active` mapping in the console.

## Feature 3 — redeploy from source with its commit

- Pure plan builder: `apps/api/tier/runtime/src/modules/deployment/services/deployment-redeploy/deployment-redeploy.ts` (+ spec).
    - Git sources (`github|gitlab|gitea|bitbucket|git`): pin `sourceConfig.commitSha ?? phaseMetadata.sourceCommit`; the branch head is never used. Missing sha → `source_unavailable` ("The recorded source names no commit, so the same source cannot be re-run.").
    - Upload: reuse the recorded `uploadId`/`uploadPath`/`fileName`; missing upload → `source_unavailable`.
    - Custom: `source_unavailable` ("A custom trigger records no reproducible source; deploy the service again instead.").
    - Non-terminal status → `status_running`; the POST refuses with `RuntimeConflict`.
    - Commit link: `${repo}/commit/<sha>` (github, gitea), `/-/commit/<sha>` (gitlab), `/commits/<sha>` (bitbucket); `.git` and trailing `/` stripped; `null` for other sources.
    - `authorKnown: false`, `authorName: null`, `authorReason`: "The provider event stored the commit ref and repository, not the commit author; open the commit link for the provider's metadata." The runtime has no provider commit-read, so this is honest absence, not a placeholder.
- Runtime routes on `depth.ts`: `GET /deployments/:id/redeploy-source` (plan), `POST /deployments/:id/redeploy-source` (queue a fresh attempt through the normal trigger path, so approval/freeze/capacity and the paused-environment guard apply again). Target is the deployment's own environment, re-resolved.
- BFF: `releaseRedeployPlanContract` / `releaseRedeployContract` (`/releases/run/:id/redeploy`), `commitInfoOf` for `releaseDetail.commitMeta`; dashboard `RedeploySourceSheet` (reused/rebuild lists, blocked reason disables confirm, optional reason, navigates to the new release) and the commit link/author line in Details.

### Accepted degraded path — "same build inputs"

The commit is exact; the **build inputs are the service configuration as saved today**, not the historical snapshot. The sealed manifest stores env/config **hashes**, not values, so an exact-input rebuild is what `replay` already does — and replay rebuilds nothing. This split is stated in the UI ("The saved service configuration is reused as it stands today") and in the runtime's reused/rebuilt lists. If exact historical inputs are required later, extend the persisted queue-job context the way `retry` already does (DEPLOY-004) instead of the trigger path.

## Integration snippets (primary only)

1. **Barrel export — already landed** in commit `9d4b45720`:

    ```ts
    // packages/contracts/runtime/modules/deployment/index.ts (re-export block)
    export * from './depth'
    export * from './window'
    ```

    Keep the depth procedures **out** of the aggregate `deploymentContract`; `deploymentDepthRouter` is a separate router for the BFF client (same rule as `passport.ts`).

2. **Types:** `cd packages/contracts/runtime && bun run build:types` — `dist/types/modules/deployment/depth.d.ts` is generated (verified). Do this after any contract edit; it is workspace-level, not root `build:types`/turbo.

3. **No module/provider/controller registration needed** for the runtime routes: the four `@Implement` methods live on the existing `DeploymentController`, and the two pure builders are plain imports. `deployment.module.ts` needs no E04 hunk.

4. **API snapshot/SDK/reference:** after the remaining runtime wiring lands, regenerate them with the repo's established step (as in `08324a661`) and commit the output with the bundle.

5. **Runtime repository hunks are selectively staged:** `deployment.repository.ts` also carries other bundles' uncommitted work. Stage only:
    - `resolveEnvironment`: `isActive` in the return type and select;
    - `findDeploymentQueueAttempts`, `findDeploymentBuildAttempts`, `findDeploymentPromotionForTarget` (plus their row types) after `findLogs`.

## Gates actually run

| Command                                                                                                      | Result                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cd apps/api/tier/runtime && bun x vitest run …/deployment-timeline/…spec.ts …/deployment-redeploy/…spec.ts` | 2 files, **14 tests passed**                                                                                                                                                                                                                                                          |
| `cd packages/contracts/runtime && bun x vitest run modules/deployment/depth.spec.ts`                         | **4 passed**                                                                                                                                                                                                                                                                          |
| `cd packages/contracts/runtime && bun check --no-script`                                                     | **✓ No type errors in 134 files**                                                                                                                                                                                                                                                     |
| `cd apps/api/tier/bff && bun x vitest run src/modules/releases`                                              | 11 files, **158 tests passed**                                                                                                                                                                                                                                                        |
| `cd packages/contracts/bff && bun check --no-script`                                                         | **✓ No type errors in 97 files**                                                                                                                                                                                                                                                      |
| `cd apps/dashboard && bun x vitest run src/domains/releases`                                                 | 5 files, **88 tests passed**                                                                                                                                                                                                                                                          |
| `cd apps/api/tier/bff && bun check --no-script`                                                              | baseline dirty from other bundles; **no errors in `src/modules/releases/**` or `packages/contracts/bff/modules/releases.ts`**                                                                                                                                                         |
| `cd apps/dashboard && bun check --no-script`                                                                 | baseline dirty (fleet page, notifications settings); **no errors under `src/domains/releases/**` or `src/app/(app)/releases/**`**                                                                                                                                                     |
| `cd apps/api/tier/runtime && bun check --no-script`                                                          | baseline broken by the parallel refactor (hundreds of unrelated errors). **New files: zero errors. Repository: zero. Service/controller: only pre-existing errors at the import cascade lines (`deployment.service.ts:100`, `deployment.controller.ts:32/33`), none on added lines.** |
| `bun --bun scripts/check-access-requirements.ts`                                                             | **OK** — every served procedure declares exactly one access middleware (47 legacy excepted)                                                                                                                                                                                           |
| `bun fmt --check` on E04 files                                                                               | all clean; only the pre-existing generated `apps/dashboard/src/app/(app)/releases/[releaseId]/route.info.ts` remains unformatted (not touched by E04)                                                                                                                                 |
| polling ratchet (grep `refetchInterval`/`setInterval` in the three new components)                           | **none**                                                                                                                                                                                                                                                                              |

## Commit plan

Remaining E04 paths (grouped; the primary stages selectively where a file also carries other bundles' work):

1. **Runtime repository** — `apps/api/tier/runtime/src/modules/deployment/repositories/deployment.repository.ts` (E04 hunks only).
2. **Runtime depth services** — `apps/api/tier/runtime/src/modules/deployment/services/deployment-timeline/**` and `.../deployment-redeploy/**` (new).
3. **BFF test** — `apps/api/tier/bff/src/modules/releases/services/releases.service.spec.ts` (+60, timeline mapping).
4. **Dashboard** — `.../releases/[releaseId]/_components/{node-steps-panel,compare-releases-sheet,redeploy-source-sheet}.tsx` (new), `.../releases/[releaseId]/page.tsx`, `.../releases/_components/new-release-sheet.tsx`.
5. **This document** — `docs/feature-wave/E04-integration.md`.

Suggested messages: `feat(releases): record and compare deployment node steps` (runtime + BFF test), `feat(releases): redeploy from the recorded source and show commit provenance` (dashboard + earlier BFF), `docs(feature-wave): E04 integration`.

## Blockers

None on the feature. Two accepted absences are named above (`source_pulled`/`scheduled` not recorded; commit author never stored). The only process blocker is the shared dirty runtime file, resolved by selective staging.
