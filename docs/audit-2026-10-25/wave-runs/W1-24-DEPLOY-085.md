# DEPLOY-085
Status: done
Files:
- apps/api/tier/runtime/src/modules/deployment/services/deployment-execution-workflow.service.ts — every status/phase write the workflow persists now also emits `statusChanged` + `phaseUpdated`, and every log it appends is published as `logAppended`; an emission only fires when the repository accepted the write (a terminal row refuses it).
- apps/api/tier/runtime/src/modules/deployment/services/deployment-execution-workflow.service.spec.ts — collects the emitted sequence for one deployment (queued → building → deploying → success, with phase progress) and pins the refused-write case.
Behaviour:
- A live `deployment.stream*` subscriber now sees `building` (25%), `deploying`/`copying_files` (50%), `active`/`success` (100), `failed` (100) and every workflow log line as it happens, instead of only the queued, cancel and rollback-created events; replay is unchanged and still reads the DB.
- Rollback rows get the same live treatment (`deploying`/65 on claim, `success`/100 or `failed`/100), including the automatic-restore path (DEPLOY-071) whose logs now stream too.
- `persistRollbackExecutionResult` no longer double-publishes `success`: the executor already wrote (and emitted) it, so the terminal-guard refusal is what suppresses the second event.
Verification:
- `apps/api/tier/runtime/src/modules/deployment/services/deployment-execution-workflow.service.spec.ts` → "emits status, phase and log events in workflow order for one deployment" and "does not publish a transition the terminal guard refused".
- Integrator gate (not run here, per brief): `cd apps/api/tier/runtime && bun check --no-script`.
Remaining:
- No duplicate ad-hoc emission of these three events existed in `deployment.controller.ts` (it emits none). The only pre-workflow emissions are in `deployment.service.ts#emitLifecycleQueued` for the `queued` state, which the workflow does not own because it starts at job claim; they were kept on purpose.
- Service-scoped OBS events (`serviceStatusChanged` / `deploymentCompleted` / `deploymentFailed`) are still replay-only; the item's stated three events are done, and wiring those is an OBS workstream.
- The workflow file is also being edited concurrently by the DEPLOY-071 workstream (auto-rollback, DEPLOY-019 claim ownership, DEPLOY-054 lifecycle commands, DEPLOY-070 health gate); the merge was re-read after each write, but the integrator should confirm the combined result.
