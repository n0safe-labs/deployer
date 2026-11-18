# DEPLOY-007

Status: done

Files:
- `packages/contracts/common/src/platform-domain.schema.ts` — `deploymentEnvironmentSchema` is now a free-form environment reference (id/slug/name, trimmed, 1..128 chars); `DEPLOYMENT_ENVIRONMENT_VALUES` keeps the four legacy names only as a UI fallback.
- `packages/contracts/runtime/modules/deployment/crud.ts` — `deployment.trigger` input documents and accepts any environment reference (default still `production`); enum gone.
- `packages/nest/schema/src/global/runtime/deployment.ts` — `deployments.environment`, `deployment_streams.environment_filter` and `deployment_rules.environment` are `text`; the `deployment_environment` pg enum is deleted.
- `packages/nest/schema/migrations/global/20261118180000_0057_deployment_environment_free_form/migration.sql` — alters the three columns to `text` with a lossless cast, then drops the type.
- `apps/api/tier/runtime/src/modules/deployment/repositories/deployment.repository.ts` — `resolveEnvironmentId` replaced by `resolveEnvironment(serviceId, ref)`: resolves by id (uuid), slug or name, scoped to the service's project, returning `{id,name,type,kind}` or `null`.
- `apps/api/tier/runtime/src/modules/deployment/services/deployment.service.ts` — resolves the environment row on every path (manual, system/webhook, cascade, preview-run, rollback) and refuses an unknown one with `RuntimeNotFound`; stores the resolved name + id on the row, manifest and queue job; preview gate keyed on the row's `kind`; approval/state-machine/config-resolver get the legacy name (`kind === 'preview' ? 'preview' : type`, falling back to the stored name when the row is gone).
- `apps/api/tier/runtime/src/modules/deployment/services/deployment.service.spec.ts` — environment-aware repository double plus four DEPLOY-007 tests (schema accepts name/id, custom env stored, unknown env typed 404).
- `apps/web/src/app/dashboard/projects/[projectId]/deployments/deployments-view.tsx` — trigger form accepts every project environment (custom names included), built-ins only as a loading fallback.
- `apps/web/src/app/dashboard/projects/[projectId]/services/[serviceId]/_utils/service-header.ts` — `resolveDeployTarget` accepts any environment name; only empty/`all` is blocked.
- `apps/web/src/app/dashboard/projects/_utils/create-and-deploy.ts` — comment updated (no four-name restriction).
- `apps/api/tier/runtime/src/e2e/deployment-workflows/support/deployment-complete-strategy-context.ts` — fixtures now seed a project's four environments so the e2e trigger still resolves.
- Shared-file note: `packages/nest/schema/**` (schema + new migration) is outside the stated workstream scope but was required — a free-form name cannot be stored in a 4-value pg enum. `deployment.service.ts` is being edited concurrently by the DEPLOY-008/106 workstreams; my hunks coexist with theirs.

Behaviour:
- `POST /deployments/trigger` (and the trigger-from-event path) accepts a project environment's id, slug or free-form name; a custom environment (`qa`, `feature-x`, …) can be deployed to and is stored on the deployment row as its name plus `environmentId`.
- An unknown environment returns a typed 404 `RuntimeNotFound` naming the reference instead of being silently coerced to `production`.
- Preview gating follows the environment's `kind` (so a custom preview env is still gated); production approval and the rollback state machine still use the legacy name, derived from the row, not from client input.
- The web trigger dialog and the service header's Deploy action offer/accept custom environment names.

Verification:
- `apps/api/tier/runtime/src/modules/deployment/services/deployment.service.spec.ts` — `deploymentTriggerInputSchema (DEPLOY-007) › accepts a free-form environment name and defaults to production`, `› accepts an environment id`, `triggerDeployment › resolves a custom project environment by name and stores it (DEPLOY-007)`, `triggerDeployment › refuses an unknown environment with a typed not-found (DEPLOY-007)`; the existing `triggerDeployment › should reject preview deployment when state-machine policy disables preview creation` now exercises the kind-based gate.
- Integrator: run `cd apps/api/tier/runtime && bun check --no-script`, then the web workspace gate, and apply migration `20261118180000_0057_deployment_environment_free_form` on a dev DB (verify layout unaffected).

Remaining:
- `PROJ-066`'s project-side half (environment create/update typing, `type` no longer defaulting to `development`) is untouched; no change was needed for this item but `PROJ-065` keeps custom envs typed `development`, which is what the legacy mapping reads.
- No DB/browser verification was possible under the wave's no-build/no-test rule; a real `qa` deploy was not observed.
