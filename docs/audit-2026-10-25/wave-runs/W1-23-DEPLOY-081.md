# DEPLOY-081

Status: done

Files:
- `packages/nest/schema/src/global/project/deployment.ts` — `services.deployHookTokenHash` / `deployHookTokenPrefix` / `deployHookRotatedAt` (hash only; presence = enabled).
- `packages/nest/schema/migrations/global/20261118200000_0057_service_deploy_hook/migration.sql` — additive `ALTER TABLE services ADD COLUMN IF NOT EXISTS` ×3.
- `apps/api/shared/src/core/modules/secrets/deploy-hook-token.ts` — `dkh_` token generator, SHA-256 hashing, `timingSafeEqual` verify (one implementation, both tiers).
- `packages/contracts/project/modules/service/deploy-hook/index.ts` — `deployHook.status` (GET), `.create` (POST, rotates), `.revoke` (DELETE) on `/services/{serviceId}/deploy-hook`.
- `packages/contracts/project/modules/service/index.ts` — mounts the `deployHook` sub-router, exports it.
- `apps/api/tier/project/src/modules/service/repositories/service.repository.ts` — `findDeployHook`, `setDeployHook`, `clearDeployHook`; the DTO withholds the hash.
- `apps/api/tier/project/src/modules/service/services/service.service.ts` — `createDeployHook` (returns the token once), `getDeployHookStatus`, `revokeDeployHook`; audit log lines.
- `apps/api/tier/project/src/modules/service/controllers/service.controller.ts` — three procedures (`Service.can('update'|'read')`).
- `packages/contracts/runtime/modules/deployment/deploy-hook.ts` — `deploymentDeployHookContract`: `POST /deployments/hooks/{serviceId}`, `token`/`tag` query, declared 429.
- `packages/contracts/runtime/modules/deployment/index.ts` — mounts `deployHook`.
- `apps/api/tier/runtime/src/modules/deployment/repositories/deployment.repository.ts` — `findServiceDeployHook(serviceId)` (hash + `isActive`).
- `apps/api/tier/runtime/src/modules/deployment/triggers/deployment-trigger.ports.ts` — `DeployHookLookupPort`.
- `apps/api/tier/runtime/src/modules/deployment/triggers/deploy-hook-trigger.source.ts` — `deploy-hook` source; translates to a one-element input list, `tag` in `source.customData`.
- `apps/api/tier/runtime/src/modules/deployment/triggers/deploy-hook.service.ts` — budgets → row → constant-time verify → registry → `triggerDeploymentAsSystem`.
- `apps/api/tier/runtime/src/modules/deployment/triggers/deploy-hook.service.spec.ts` — valid, wrong, revoked, missing token, not-found, rate-limit, source translation.
- `apps/api/tier/runtime/src/modules/deployment/deployment.module.ts` — registers the source, `DeployHookLookupPort`, `DeployHookService`.
- `apps/api/tier/runtime/src/modules/deployment/controllers/deployment.controller.ts` — `deployHook` procedure (`accessPublic` with a reason — the token is the credential; token in query or `X-Deploy-Hook-Token`, client IP for the budget, 429 mapping).
- `apps/api/tier/bff/src/modules/delegation/generated/{deployment,service}.delegation.ts` — 4 typed delegations so the BFF serves the routes.
- `apps/api/tier/{runtime,project}/.../authz-declarations*.spec.ts`, `apps/api/tier/bff/src/authz-declarations.spec.ts` — declared-count bumps (55→56, 19→22, 402→406); the runtime's "gates nothing public" assertions now name the one public route and its reason.
- `docs/ORPC-TYPE-CONTRACTS.md` — new-procedure entry.

Behaviour:
- Create/rotate: `POST /services/{id}/deploy-hook` returns `dkh_…` exactly once; storing a new hash invalidates the previous token immediately (no overlap window). `GET` returns `{enabled, prefix, rotatedAt}` and can never return the token; the service DTO withholds the hash from every read model.
- Revoke: `DELETE /services/{id}/deploy-hook` clears the hash; the hook then answers 403 like a wrong token (no oracle for "was valid").
- Deploy: `POST /deployments/hooks/{id}?token=…&tag=…` verifies with `crypto.timingSafeEqual`, refuses inactive services, then dispatches through the `deploy-hook` trigger source and `triggerDeploymentAsSystem` — the same path/validation as any event-triggered deploy. `tag` lands in `source.customData.tag`.
- Rate limit: two sliding windows per process — per service (30/min) and per client IP (10/min); the budget is spent before the token is read, and a refused call is neither verified nor queued.

Verification:
- `apps/api/tier/runtime/src/modules/deployment/triggers/deploy-hook.service.spec.ts`:
  - `queues a deployment for the right token, as the system actor`
  - `refuses a wrong token without asking the trigger registry`
  - `refuses a REVOKED token: no stored hash means no token matches`
  - `refuses a call with no token at all` / `answers not-found for a service that does not exist`
  - `rate-limits per service, and a refused call is not queued`
  - `claims a deploy-hook event and translates it, tag included`
- Integrator gate: `cd apps/api/tier/runtime && bun check --no-script`; `cd apps/api/tier/project && bun check --no-script`; plus `packages/nest/schema` and `packages/contracts/{project,runtime}` type-check/build:types. Also `bun scripts/check-contract-implementations.ts` and `bun scripts/check-service-surface-parity.ts`.

Remaining:
- No web panel: the settings UI (WEB-085) is not part of this item and the web build cannot be validated in this wave. The data layer it needs is `orpc.service.deployHook.{status,create,revoke}` via the new BFF delegations.
- The BFF delegation files are generated; entries were written by hand in generator shape — re-run `python3 scripts/gen-bff-delegation.py` and diff to confirm.
- `force` is deliberately NOT implemented: the deployment service already owns "already running" policy per origin; a hook-only bypass would be a second, contradicting rule.
- Public reachability of `POST /deployments/hooks/:id` depends on the ingress/compose route for the runtime tier (not changed here).
- Migration was hand-authored (no `db:global:generate` in this wave); it matches the Drizzle columns exactly (`timestamp` without time zone).
