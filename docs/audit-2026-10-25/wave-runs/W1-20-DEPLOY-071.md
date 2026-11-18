# DEPLOY-071

Status: done

Files:
- apps/api/tier/runtime/src/modules/deployment/services/deployment-execution-workflow.service.ts — on a failed container lifecycle, restore the previous successful deployment from its sealed manifest/recorded image (`restorePreviousHealthyDeployment`), reusing the DEPLOY-006 replay path via a `restore` mode on `applyContainerLifecycle`; one attempt, skipped for a failed rollback.
- apps/api/tier/runtime/src/modules/deployment/services/deployment-execution-workflow.service.spec.ts — gate-failure specs (docker + swarm restore, failed row preserved, rollback-of-rollback skipped).
- apps/api/tier/runtime/src/modules/runners/docker/docker-runtime-runner.service.ts — a running container with the same name and image is verified in place instead of stopped/recreated, so the restore does not drop the requests it exists to protect.
- apps/api/tier/runtime/src/modules/runners/docker/docker-runtime-runner.service.spec.ts — reuse-path spec.

Behaviour:
- Any runner's failure (health gate, route, runtime) now converges the service back to the previous successful deployment: its sealed manifest supplies the runner + options, its recorded image/container name are replayed, no build runs.
- The failed deployment stays `failed` and keeps its own artifact fields; the restore writes no status to it (status/artifact write and the "timeline persisted" line are skipped in restore mode).
- The failed deployment's timeline gets `auto_rollback_start`, then `auto_rollback_complete` ("Still serving deployment <id> (<image>)") or `auto_rollback_fail`; `auto_rollback_skipped` explains a refusal. `rollbackStarted`/`rollbackCompleted` events fire with from=failed, to=previous.
- `metadata.autoRollback = { status, attempts, targetDeploymentId, containerImage, containerName, reason?, recordedAt }` records the outcome for the deployment detail surface.
- Bounded: `AUTO_ROLLBACK_MAX_ATTEMPTS = 1` (one restore per failed attempt); a failed attempt that is itself a rollback is never rolled back again; no earlier success, or a previous row without manifest/image/container name, is skipped with a reason instead of guessed.
- Docker: the previous container is still serving after a failed deploy (the failing run only replaces its own containers), so the reuse check verifies it and leaves it running; a missing/stopped/other-image container is recreated from the previous image after the failed candidate's containers are removed.

Verification:
- apps/api/tier/runtime/src/modules/deployment/services/deployment-execution-workflow.service.spec.ts: `automatic rollback on a failed attempt (DEPLOY-071)` — 4 cases: restores the previous sealed image under its own container name exactly once without rebuilding; keeps the failed deployment failed and records `autoRollback`+`Still serving`; restores a swarm deployment with the sealed plan runner; skips when the failed attempt is itself a rollback.
- apps/api/tier/runtime/src/modules/runners/docker/docker-runtime-runner.service.spec.ts: `reuses a running container with the same name and image instead of recreating it (DEPLOY-071 restore)`.
- Not run in this workspace (wave brief forbids build/test); integrator: `cd apps/api/tier/runtime && bun check --no-script`.

Remaining:
- The restore reuses the failing attempt's job context for env vars/storage (the workflow has no port to the previous deployment's queue payload); the previous sealed manifest's `runtimeRunnerOptions` are restored as-is. Fetching the previous job snapshot would need a queue port on the workflow.
- No UI change: `metadata.autoRollback` and the `Still serving …` log line are persisted, but the deployment-detail copy that renders them is a web change outside this workstream.
- The compose runner (`docker_compose`) gets the same workflow-level restore, but compose project/teardown semantics were not exercised; a failed compose restore is recorded as `auto_rollback_fail` rather than hidden.
- This file is under concurrent edit by another workstream (DEPLOY-005 digest pinning landed inside `restorePreviousHealthyDeployment` while this item was written); the two changes compose but were not compiled together here.
