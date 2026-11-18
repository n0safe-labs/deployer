# C1 — Deploy target by `environmentId`
## Contract

`packages/contracts/runtime/modules/deployment/crud.ts`:
- `deploymentTriggerInputSchema` gains `environmentId: z.uuid().optional()` — the
  authoritative deploy target (the environment row).
- `environment` loses `.default('production')`, stays accepted for existing
  callers. A request naming neither is rejected server-side, so no trigger falls
  back to production. Type-safe: existing callers all pass it.

## API (runtime deployment module)

- `deployment.repository.ts`: `findEnvironmentById` →
  `{ id, projectId, name, kind, requireApproval }`.
- `deployment.service.ts`: `resolveDeployEnvironment` runs before the approval
  gate and the queue. `environmentId` is read, its `projectId` compared with the
  service's project: missing row → `RuntimeNotFound`, foreign project →
  `RuntimeInvalid`. `queueTriggeredDeployment` now takes the resolved target.
- `deployment-request-resolution.ts`: `toLegacyDeploymentEnvironment` maps a row
  to the strict `deployments.environment` enum. Custom names are bucketed by KIND
  (`preview`/`ephemeral` → `preview`, else `staging`), never `production`; the row
  id is the real target.
- Approval: still `production`, plus any target environment whose
  `security_settings.require_approval` is set.

## Web

- `_utils/service-header.ts`: `resolveDeployTarget(selectedEnv, links, serviceId)`
  → `{ environmentId | environment, name, blockedReason }`. The switcher name is
  matched to the service's own environment link, so `qa` deploys to `qa`; `all`,
  unknown names and disabled links disable the button and say why.
- `_components/service-actions.tsx`: reads the (cached)
  `useProjectServiceEnvironmentLinks`, sends `environmentId` when the row is known,
  legacy name only as fallback; button/toast read `Deploy to <env>`.
- `apps/web/src/domains/deployment/**`: no edit — endpoints/hooks derive their
  input from the contract, so `environmentId` is exposed automatically.

## Follow-ups

- `triggers/github-push-trigger.source.ts` still defaults a webhook push to
  `production` when no env is pinned (system path). Should send the env id.
- The service does not check `service_environment_links.is_enabled` server-side;
  only the UI does.
- `deployments-view.tsx` / `_utils/create-and-deploy.ts` still send the legacy
  name (custom envs unsupported there).
- No tests added/run: `resolveDeployTarget` and `toLegacyDeploymentEnvironment` want
  coverage (spec files outside owned paths). No builds/type-checks/`dr:build` run.
- `makeDeploymentService(ports)` debt left as-is; new logic is a plain function + a
  repository method — no new `make*`, port or ports entry.
