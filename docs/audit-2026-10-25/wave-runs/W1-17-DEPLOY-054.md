# DEPLOY-054

Status: done
Files:
- `packages/contracts/entities/src/entities/service/runner-config.schema.ts` — typed `preDeployCommand`, `postDeployCommand`, `lifecycleCommandTimeoutSeconds` on the runner config (every `executionShape` runner: manual/kubernetes/worker-runtime/nomad; compose/orchestrator/static deliberately excluded — no single workload to run a release phase in).
- `apps/api/tier/runtime/src/modules/deployment/services/deployment-request-resolution.ts` — `resolveLifecycleCommands` reads the saved `builderConfig`; `ResolvedDeploymentSettings.lifecycleCommands` and `effectiveConfig.lifecycleCommands` (so the sealed plan, and its `planHash`, include the release phase).
- `apps/api/tier/runtime/src/modules/deployment/services/deployment.service.ts` — the release phase travels in the queue job's `executionPlan`.
- `apps/api/tier/runtime/src/modules/deployment/queue/deployment-queue.worker.service.ts` — `executionPlan.lifecycleCommands` schema + passthrough into the worker result; the plan's `runner` now uses `RUNTIME_RUNNER_KINDS` (the local list dropped the whole plan, release phase included, for a `swarm` deploy).
- `apps/api/tier/runtime/src/modules/deployment/services/deployment-command.service.ts` — new `DeploymentCommand` service: runs one command in a one-shot container off the deployment image (env, workload network, registry auth), waits with a timeout, kills + captures logs, always removes it.
- `apps/api/tier/runtime/src/modules/deployment/services/deployment-execution-workflow.service.ts` — `pre_deploy` before route sync / before the runner starts; `post_deploy` after the runtime result and before the `success` write; both refusals throw `RuntimeInvalid` (deployment marked `failed`); output redacted and logged; suppress DEPLOY-071's restore when the pre-deploy phase refused (nothing was replaced).
- `apps/api/tier/runtime/src/modules/deployment/repositories/deployment.repository.ts` — `recordSchemaMigration` merges `schemaMigrated: true` + `schemaMigration` into the sealed release manifest, like `recordReleaseArtifact`.
- `apps/api/tier/runtime/src/modules/deployment/deployment.module.ts` — provides `DeploymentCommand` and `RunnerEnvPort` (platform-overlay fallback, same as the docker runner), injects the executor into the workflow.
- `apps/api/tier/runtime/src/modules/deployment/services/deployment-command.service.spec.ts` — new spec.
- `apps/api/tier/runtime/src/modules/deployment/services/deployment-execution-workflow.service.spec.ts`, `deployment.service.spec.ts`, `deployment-request-resolution.spec.ts` — new cases + the new workflow port.

Behaviour:
- A service can save a release-phase command. The pre-deploy command runs ONCE in a throwaway container built from the image being released, before any route is touched or any new container starts; a non-zero exit or a timeout aborts the attempt with the previous version still serving, and the deployment is marked `failed`.
- The post-deploy command runs in the same kind of container after the new version passed its health gate, before the deployment is recorded `success`; a non-zero exit marks the deployment `failed` per policy.
- Command stdout+stderr is captured into the deployment log as one bounded row (16 KB tail) with every value of the deployment's environment variables redacted, plus a summary row with exit code/duration; the command itself is redacted the same way before it is logged or hashed into the manifest.
- A successful pre-deploy sets `schemaMigrated: true` and `schemaMigration: { command, ranAt, exitCode }` on the sealed release manifest (what IDEA-055's rollback planning reads).
- Rollback and self-replay never run the release phase: their result carries no commands, so a revert cannot re-migrate the schema.

Verification:
- `apps/api/tier/runtime/src/modules/deployment/services/deployment-command.service.spec.ts` — `DeploymentCommand (DEPLOY-054)`: runs/removes the one-shot container, is not labelled as a managed workload, kills on timeout.
- `apps/api/tier/runtime/src/modules/deployment/services/deployment-execution-workflow.service.spec.ts` — `release phase (DEPLOY-054)`: pre-deploy refusal aborts before the runner (no `execute`, status `failed`, no `schemaMigrated`); post-deploy failure fails the deployment after one rollout and records the migration; order pre → rollout → post; nothing runs when unconfigured.
- `apps/api/tier/runtime/src/modules/deployment/services/deployment-request-resolution.spec.ts` — resolves the commands (and timeout) from the saved config into the plan; null when unconfigured.
- Integrator gate: `cd apps/api/tier/runtime && bun check --no-script` (the contracts change is a type-level addition; `packages/contracts/entities` consumers are unchanged).

Remaining:
- The web service-config form has no fields for the commands yet (`PROJ-046`/`FEAT-066`/`DEPLOY-065` web work); the fields are settable through `service.create/update` `builderConfig`.
- The command runs as a plain one-shot container on the deploy node, not a swarm `replicated-job`; upgrade if a release phase ever needs cluster scheduling or must run on a non-manager node.
- No storage binds are passed to the command container — add them when a migration needs the service's mounted volume (e.g. a sqlite-on-volume service).
- No re-run on rollback/replay by design; if a "revert migration" (`down` command) is wanted, that is IDEA-055's compensation work.
