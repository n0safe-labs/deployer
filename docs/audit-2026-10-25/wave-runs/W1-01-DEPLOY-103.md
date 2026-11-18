# DEPLOY-103

Status: done

Files:
- apps/api/tier/runtime/src/modules/deployment/triggers/github-pull-request-trigger.source.ts — new `GithubPullRequestTriggerSource`: claims `github/pull_request` for opened/synchronize/reopened, resolves the repo to a linked service, and produces `environment: 'preview'` + `source.pullRequestNumber` + `branch: refs/pull/N/head` + the PR head sha.
- apps/api/tier/runtime/src/modules/deployment/deployment.module.ts — registers `GithubPullRequestTriggerSource` beside the API and push sources.
- apps/api/tier/runtime/src/modules/deployment/triggers/deployment-trigger-registry.service.spec.ts — pins the source: claimed actions, the preview/PR trigger input, and the unlinked-repository no-match.
- apps/api/tier/fleet/src/modules/providers/code/github/services/github-webhook-dispatch.service.ts — the single-service fallback now KEEPS the relay's `deploymentId` and passes it (or the run's root deployment) to preview provisioning as `deploymentId`.
- apps/api/tier/fleet/src/modules/providers/code/github/services/github-webhook-dispatch.service.spec.ts — fallback test asserts the relayed deployment id reaches provisioning; fake carries the `canProvisionPreview`/`enqueuePreview` surface the dispatch now calls.

Behaviour:
- A GitHub PR event relayed by fleet no longer dies at `no_trigger_source:github/pull_request`: the registry now has an owner, so the runtime queues a deployment through `triggerDeploymentAsSystem` with `environment: 'preview'` and the PR number. The checkout is the PR ref (`refs/pull/N/head`) with the head sha, overriding the service's saved branch, so the preview builds the PR's code.
- When no dependency-graph plan exists (single-service fallback), the preview row is written against the deployment that this PR's event queued, instead of `findLatestDeploymentByService` (which could attach the row to any other deployment of the service).
- Existing route resolution needs no change: `platform-ingress`’s `previewRoutes()` already targets `deployment.containerName`, so the preview host follows the preview deployment rather than the stable one once the row points at it.

Verification:
- `apps/api/tier/runtime/src/modules/deployment/triggers/deployment-trigger-registry.service.spec.ts` — `describe('GithubPullRequestTriggerSource')` (3 cases).
- `apps/api/tier/fleet/src/modules/providers/code/github/services/github-webhook-dispatch.service.spec.ts` — "falls back to the single-service trigger when no topology plan exists, and links the row to that deployment".
- Integrator: run `cd apps/api/tier/runtime && bun check --no-script` and `cd apps/api/tier/fleet && bun check --no-script` (not run here: wave rule forbids build/test).

Remaining:
- Per-PR runner isolation: a pure fallback preview still runs under the environment-keyed swarm name (`deployer-<svc>-preview`), distinct from stable but shared by two simultaneous PRs of the same service; `<svc>-pr-N` naming needs the runner naming seam, which the preview-run path (PROJ-164) and DEPLOY-125 share — left to that owner.
- Compilation/tests unverified in this workstream per the wave brief; the fleet dispatch file and its spec were being edited concurrently by the DEPLOY-104/107 agent, so the spec above reflects the dispatch surface found on disk (`canProvisionPreview` + `enqueuePreview`).
