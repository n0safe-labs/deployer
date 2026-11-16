# ERRATA — where the audit reports disagree (verified 2026-11-16)

> `DOC-037`. These are the twelve contradictions `journeys-docs.md` lists. Each
> answer was re-read in the current tree; where a report was right, it says so.
> Reports carry a pointer to this file at the top. Fix the report inline when the
> answer is short; keep the longer reasoning here.
>
> Scope note: the audit set was written against `v3/` and `apps/api-services/`.
> The cutover finished on 2026-10-27: one backend at `apps/api/{bff,services,shared}`,
> `apps/api-services/` gone, monolith gone. Any path in an audit report that
> points at either old tree is history, not a live claim.

## 1. Rollback / cancel / retry

- **Rollback — neither "REAL" nor "broken UI".** The UI now resolves the previous
  successful deployment and sends `body.targetDeploymentId`
  (`apps/web/src/app/dashboard/projects/[projectId]/deployments/page.tsx`).
  The runtime has no rollback executor and throws
  `Use "Redeploy latest" (retry) until rollback lands.`
  (`apps/api/services/runtime/src/modules/deployment/services/deployment.service.ts:1092-1130`).
  Grade: **not supported, honest failure**.
- **Cancel — real.** `cancelDeployment` marks `cancelled`, cancels queued jobs
  (`cancelJobsForDeployment`) and the worker interrupts the building fiber.
  Not a DB flip.
- **Retry — real, keeps the plan.** `retryDeployment` copies the original job's
  persisted `context` (execution plan, runtime env, storage binding, dependency
  graph) before enqueuing `type: 'retry'` (`DEPLOY-004`).

## 2. GitHub webhooks / PR previews / ZIP upload

- **Webhooks — implemented, unproven live.** Per-app secret, raw-body HMAC
  (`apps/api/services/fleet/src/modules/providers/middleware/github-webhook-auth.middleware.ts`),
  durable dedupe (`webhook-idempotency.service.ts`), PR dispatch and push relay,
  and `findServiceBySourceUrl` resolution. The old "always 401 / re-serialised
  JSON" defects are gone. No stack run.
- **PR previews — implemented, unproven live.** `preview-provisioning.service.ts`
  plus TTL cleanup and preview topology contracts/pages. No e2e proof of a real
  PR build.
- **ZIP upload — backend yes, UI no.** `deploymentContract.uploadBundle` is
  implemented in the runtime controller; no web upload flow was found.

## 3. Two BFFs

**False.** Setup has one topology: `svc-bff` + 5 `svc-*`, scheduled by
`ServicesTierProvisioner`; `ApiServiceProvisioner` only resolves `svc-bff`. There
is no `provision_api` step, no `BffServiceProvisioner`, no `deployer-bff`, no
`deployer-api`. `DEPLOYER_API_TARGET=svc-bff` is the only ingress switch
(`docs/qa/api/topology.md`).

## 4. Does `apps/api` compile?

**Moot.** The monolith was deleted 2026-10-27; `@repo/nest-*` imports no longer
exist in the tree. The tier's own type state is measured in item 8.

## 5. Compose / nixpacks runners

Both build through real strategies now (`builders/strategies/*`, buildpack
family), and a missing builder fails with a named reason instead of succeeding
with `nginx:alpine`. **Compose still runs the wrong artifact**: the compose
runtime runner falls back to `nginx:alpine` and `SwarmComposeRealizer` is called
by nothing. Grade: build PARTIAL, run gap stated in the code.

## 6. API keys, 2FA, passkeys

- **API keys:** the header mismatch is fixed — the BFF forwards the caller's key
  as `x-api-key` (`apps/api/bff/src/clients/service-auth-context.ts:67-68`).
  Scoped tokens and a token UI remain open.
- **2FA:** `useTwoFactor({ issuer: 'Deployer' })` is registered. Enrolment and
  sign-in challenge completion are **not verified end to end**.
- **Passkeys:** `usePasskey` is registered with `PASSKEY_RPID`/`PASSKEY_ORIGIN`
  overrides and defaults derived from `AUTH_BASE_DOMAIN`/`APP_URL`. Ceremony not
  verified end to end.

## 7. Agent Auth

`plugins/index.ts` exports `agentAuth`, and `packages/auth/src/server/plugins/agentAuth.ts`
builds it — but `packages/auth/src/server/auth.ts` does **not** register it in
the `plugins` array. The passkey plugin is registered and is the intended
step-up factor for agent capabilities. Any SUB-A/MCP idea that assumes agent
capabilities must register the plugin first.

## 8. Type / lint gate — measured

Re-measured 2026-11-16 with one `turbo run type-check` over the tier, web, setup
and doc. It was **not** clean:

| Package | Type errors | Notes |
|---|---:|---|
| `shared` | 17 | `core/modules/notifications/{channels-service,dispatcher,repository}.ts`; 3 `Cannot find module '../../database/storage'` |
| `svc-identity` | 6 | invitation service/controller return types vs Effect service shape |
| `svc-project` | 6 | `deployment-rule.repository.ts` `delete` signature |
| `svc-fleet` | 4 | `cluster.controller.ts` input shape (`.body`) and `cluster.service.ts` Effect/return typing |
| `bff`, `svc-health`, `setup`, `doc` | 0 | clean |
| `apps/web` | 0 | run separately: `cd apps/web && bun check --no-script` — 977 files clean |
| **Total measured** | **33** | `svc-runtime` did not run (turbo stopped on the first failures) |

This retires both "~345 errors" (ops.md cached log) and "0 production type
errors" (cutover doc). The gate is red in the tree today. **Caveat:** the run was
taken in a worktree that also held unrelated in-progress work (notifications,
invitations, static-site runner), so the 33 are a snapshot of this tree, not a
clean-baseline number; re-run before quoting a release figure. Reproduce with:

```bash
bun x turbo run type-check --filter=@deployer/bff --filter=@deployer/shared \
  --filter=@deployer/svc-fleet --filter=@deployer/svc-health \
  --filter=@deployer/svc-identity --filter=@deployer/svc-project \
  --filter=@deployer/svc-runtime --filter=@deployer/web \
  --filter=@deployer/doc --filter=@deployer/setup
```

## 9. E2E counts — measured method

The reports counted different things. Recorded rule from now on: **state the
path and the file kind**, not "tests".

- 323 `*.spec.ts` files under `apps/api` (2026-11-16).
- 107 `*.spec.*`/`*.test.*` files under `apps/web/src` (2026-11-16).
- Executed-test totals are only quoted with the command and profile that
  produced them. The last recorded executed total for the API suites is 1615
  across 7 suites (2026-10-25), not re-run here.
- E2E files: the 2026-10-27 port outcome is recorded in
  `e2e-port-plan.md` (mesh unit specs, BFF `module-contract-surfaces`,
  `project`/`health` boot e2e). Browser e2e remains scaffolded only.

## 10. Domain instructions

Both pages now consume the returned instructions and expose a Verify action:
`dashboard/projects/[projectId]/domains/page.tsx` (`created.verificationInstructions.instructions`,
`onVerify`) and `dashboard/network/domains/page.tsx` (`useVerifyProjectDomain`,
`handleVerify`). The mismatched challenge-string generation inside the API is a
separate open item.

## 11. Domain management "REAL"

**REAL at the code boundary, not end-to-end proven.** Verification now passes
the real actor (`project-domain.controller.ts:93-104`), checks project access,
and `verificationStatus !== 'verified'` blocks service-domain routing
(`domain-service.service.ts:136`). Platform-host reservation, per-domain TLS and
custom domains on a tunnel edge remain open.

## 12. Env encryption

**Parity is right, the gap catalogue is wrong.** The live store is still
`service.environmentVariables` jsonb; the encrypted `environment_variables`
table has no readers/writers outside `backfill-env-secrets.command.ts`. Column
codecs seal every write on the 11 encrypted columns, but that table is not the
deployment path, so "env secrets plaintext" is still true for deployed env vars.
