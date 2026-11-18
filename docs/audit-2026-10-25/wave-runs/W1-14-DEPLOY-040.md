# DEPLOY-040

Status: done

Files:
- `apps/api/tier/runtime/src/modules/deployment/queue/deployment-queue.worker.service.ts` — cleanup of the deployment checkout after every attempt's terminal write, guarded by the deployment row's status; a cleanup defect is logged, never raised.
- `apps/api/tier/runtime/src/modules/deployment/queue/deployment-queue-reconciliation.service.ts` — the reconciler (boot pass + zombie sweep) removes the checkout of every row it settles.
- `apps/api/tier/runtime/src/modules/deployment/deployment.module.ts` — injects `GitService` into `DeploymentQueueReconciliation`.
- `apps/api/tier/runtime/src/modules/deployment/queue/deployment-queue.worker.service.spec.ts` — harness takes an extra context; four DEPLOY-040 specs.
- `apps/api/tier/runtime/src/modules/deployment/queue/deployment-queue-reconciliation.service.spec.ts` — one DEPLOY-040 spec (settled row cleaned, a throwing cleanup does not break the pass).

Behaviour:
- A deploy or retry that reaches `success`, `failed` or `cancelled` deletes `$WORKSPACE_DIR/deployment-<id>` once the attempt is over — after the container rollout, so the compose runner still finds its checkout while deploying.
- An attempt that is not terminal keeps its workspace: a retryable failure re-queues the job and a lost lease hands it to another worker, so that attempt still owns the directory. A retry is a new deployment id with its own directory, so a retry's checkout is never touched by the previous attempt's cleanup.
- A crash- or timeout-stranded row settled by the boot reconciler or the zombie sweep is cleaned as well (`hasLiveJobForDeployment` already gates that path, so no live attempt loses its checkout).
- A cleanup that throws (or a row lookup that fails) logs a warning and leaves the deployment's outcome untouched; a context without the checkout service (spec harnesses) simply skips cleanup.
- No contract or `GitServiceShape` change was needed: `cleanupDeployment` already existed and had no caller.

Verification:
- `apps/api/tier/runtime/src/modules/deployment/queue/deployment-queue.worker.service.spec.ts` — `workspace cleanup (DEPLOY-040) › removes the workspace once the attempt reached a terminal status`, `… › keeps the workspace when the attempt is not terminal (lease lost, retry re-queued)`, `… › leaves the retry attempt workspace alone when the failed one is cleaned`, `… › logs a cleanup failure instead of failing the deployment`. The specs put `BuilderGitPort` on the worker instance's host context (that is where the worker reads it from, not on the effect's requirement channel) and use the real `GitService` over a temp root, so removal is exercised on disk.
- `apps/api/tier/runtime/src/modules/deployment/queue/deployment-queue-reconciliation.service.spec.ts` — `removes the settled deployment workspace, including a cleanup that throws (DEPLOY-040)`.
- The integrator's gate (`cd apps/api/tier/runtime && bun check --no-script`) is the only compile/test run; nothing was executed here per the brief.

Remaining:
- There is no `timeout` deployment status of its own: a timed-out build fails through the normal queue-failure path, so the worker covers it; a row that strands past the deadline is settled by the DEPLOY-078 zombie sweep, which now cleans too.
- First gate run exposed a spec-wiring bug, not a worker bug: the git port was provided to the effect's context while the worker reads collaborators from `host.context()`, so the guard found no checkout service. The specs now build the worker with the port on its instance.
- Second gate run exposed a naming bug in the same specs: `createQueueJob` defaulted `payload.deploymentId` to `deployment-<jobId>`, and `GitService.workspaceOf` prefixes `deployment-` again, so cleanup targeted `deployment-deployment-<jobId>` while the seed created `deployment-<jobId>`. The DEPLOY-040 jobs now pass the bare deployment id (`job-cleanup`, `job-live`, `job-prev`, `job-busy`) and the seed/`findById` use the same value; the worker is unchanged.
- The worker file is shared with other in-flight workstreams; my hunks coexist with theirs (DEPLOY-010/020/021/022/048/050/054) and were not reformatted.
