# B02 — release control plane: integration notes

Branch `rewrite-v3`. This document lists every edit that must be made **outside**
the B02-owned files (shared barrels, module roots, Dockerfile, BFF wiring,
deploy-path chokepoints). B02 never edits those files; apply these snippets
during integration.

Migration slots owned by B02: **0122, 0123, 0124 only**. B01 owns 0119–0121 and
its timestamps start at `20261209200000`; the B02 timestamps sort after them
and stay strictly increasing.

| Slot | Directory                                        | Purpose                            |
| ---- | ------------------------------------------------ | ---------------------------------- |
| 0122 | `20261209210000_0122_release_policy_enforcement` | `deployment_trigger_events` ledger |
| 0123 | `20261209211000_0123_service_compose_reviews`    | server compose-review baseline     |
| 0124 | `20261209212000_0124_deployment_schedule_state`  | deployment schedule state          |

## 1. Production API image needs `git`

`infra/docker/builder/api/Dockerfile.api.prod` is generated; edit the source
template and regenerate. The exact line to change is the apk install that starts

```
RUN apk add --no-cache libc6-compat tar jq nodejs wget dumb-init docker-cli docker-cli-compose docker-cli-buildx
```

Add `git openssh-client`:

```
RUN apk add --no-cache libc6-compat git openssh-client tar jq nodejs wget dumb-init docker-cli docker-cli-compose docker-cli-buildx
```

Locations: `infra/docker/builder/Dockerfile.base:32` (source) and the generated
`infra/docker/builder/api/Dockerfile.api.prod:52`. The config-repo publish path
shells out to `git` (`config-repo-git.ts`); without it the production image
cannot clone/commit/push a config repository.

## 2. Schema registration (shared barrels + ownership)

`packages/nest/schema/src/global/runtime/index.ts`

```ts
export * from './deployment-trigger-event'
export * from './deployment-schedule-state'
```

`packages/nest/schema/src/global/project/index.ts`

```ts
export * from './service-compose-review'
```

`packages/nest/schema/src/ownership/table-ownership.ts` — runtime section
(beside `deployments: 'runtime',`):

```ts
deployment_trigger_events: 'runtime',
deployment_schedule_states: 'runtime',
```

project section (beside `service_release_policies: 'project',`):

```ts
service_compose_reviews: 'project',
```

`service_compose_reviews` is written by svc-project and read by svc-runtime in
the queue gate, so it also needs a `SHARED_TABLES` entry:

```ts
{
    table: 'service_compose_reviews',
    writer: 'project',
    readers: ['runtime'],
    reason: 'the queue worker enforces the reviewed compose baseline before executing a deployment, so runtime reads the row project writes; the dashboard never owns the gate.',
},
```

## 3. Runtime module registration

`apps/api/tier/runtime/src/modules/deployment/deployment.module.ts`

```ts
import { DeploymentTriggerEventStore } from './triggers/trigger-event.store'
import { ScheduleDeploymentTriggerSource } from '../schedules/schedule-deployment-trigger.source'

// DeploymentTriggerRegistry factory array, after `new DeployHookTriggerSource(),`:
new ScheduleDeploymentTriggerSource(),

// providers, beside `{ provide: DeploymentEventTriggerService, ... }`:
{ provide: DeploymentTriggerEventStore, useClass: DeploymentTriggerEventStore.live },
```

The event-trigger service now lists `DeploymentTriggerEventStore` in its Effect
requirements, so boot fails until the provider exists. The schedule clock
dispatches through the exported `DeploymentService.triggerDeploymentAsSystem`
(via `ScheduleDeploymentDispatchPort` `useExisting: DeploymentService`), so
`DeploymentEventTriggerService` does not need a new export.

Project compose-review module — import in
`apps/api/tier/project/src/app.module.ts`:

```ts
import { ComposeReviewModule } from './modules/config-repo/compose-review/compose-review.module'

// imports array, beside ConfigRepoModule:
ComposeReviewModule,
```

## 4. Deploy-path enforcement (not owned; exact snippets)

### 4.1 `resolveDeploymentAttempt` (manual + event + auto + cascade)

`apps/api/tier/runtime/src/modules/deployment/services/deployment.service.ts`
after the stored settings resolve (~2465–2480), before the existing trigger
policy refusal (~2524):

```ts
import { evaluateDeploymentAttemptPolicy } from '../triggers/release-policy.gate'

// The scheduler dispatches as a system actor with origin `event`; its actor id
// is `schedule:<id>`. Every other system dispatch keeps its provider source
// type, which the gate treats as non-schedule.
const triggerSourceId =
    systemActor?.startsWith('schedule:') === true
        ? 'schedule'
        : policyOrigin === 'auto-update'
          ? 'image'
          : systemActor !== null
            ? (input.source?.sourceType ?? 'event')
            : null

const releasePolicyDecision = evaluateDeploymentAttemptPolicy({
    origin: policyOrigin ?? (systemActor === null ? 'manual' : 'event'),
    providerConfig: storedService.providerConfig,
    settings: storedSettings,
    sourceId: triggerSourceId,
})
if (!releasePolicyDecision.allowed) {
    throw new DeploymentRefused({
        // core/runtime.errors.ts is excluded and its union has no release
        // codes yet; the exact code is carried in the reason.
        code: 'deployment_policy_invalid',
        reason: `${releasePolicyDecision.reason} (${releasePolicyDecision.code})`,
    })
}
```

Manual origins short-circuit to allowed (a person may deploy what the policy
would not deploy automatically). `schedule` mode is allowed only for the
`schedule` source. The policy's windows/approvals are already read by the
existing gates through the mirrored `service_settings` keys, so no extra call is
needed for them.

### 4.2 Rollback / promote / retry

These paths bypass `resolveDeploymentAttempt`. Call the same gate at
`deployment.service.ts` ~4864 (rollback), ~5276 (promote), ~5721 (retry) with
`origin: 'manual'` and the settings already resolved there; the gate
short-circuits before reading the mode, so they only need the same refusal
handling.

### 4.3 Automatic rollback policy

`apps/api/tier/runtime/src/modules/deployment/services/deployment-execution-workflow.service.ts`
~1039–1140 currently restores the previous healthy deployment unconditionally.
Read the mirrored `releases.rollback` setting before
`restorePreviousHealthyDeployment`:

```ts
const rollback = readRollbackPolicy(deployment) // { enabled, automatic, strategy, maxAttempts }
if (!rollback.enabled || !rollback.automatic) {
    await skip('The saved release policy does not allow an automatic rollback')
    return
}
```

`buildReleaseManifest` should seal the same object so a retry/rollback keeps the
policy it started under. B02 owns a queue-level check for requested rollback
jobs (`release-rollback.gate.ts`); this snippet is the auto-rollback half.

## 5. Fleet tag-push classification (not owned; exact snippet)

A GitHub tag push arrives as `push` with `ref: refs/tags/<tag>`. Fleet currently
classifies it as a branch and can drop it as `no_rule_matched` before relaying.

`apps/api/tier/fleet/src/modules/providers/code/github/services/deployment-gate.ts`

```ts
/** `refs/tags/v1` is a tag publication, not a branch push. */
export function isTagRef(ref: string): boolean {
    return ref.startsWith('refs/tags/')
}
```

`apps/api/tier/fleet/src/modules/providers/code/github/controllers/github.webhooks.controller.ts`
`pushSkipReason` (~91–119):

```ts
const isTag = isTagRef(payload.ref)
const refName = shortRef(payload.ref)
// ...
rules.resolveAction({
    projectId: service.projectId,
    event: isTag ? 'tag' : 'push',
    ...(isTag ? { tag: refName } : { branch: refName }),
    changedFiles: changedFilesFromPush(payload),
})
```

`GithubRuleEvaluationInput` already accepts `tag`, and
`github-deployment-rule.service.ts` matches `rule.event === 'tag'`. Without this,
a project with deployment rules can still drop a tag push before runtime sees
it; runtime handles the relayed event correctly.

## 6. BFF wiring (not owned)

### 6.1 `services.composeReview.*`

The BFF contract is in `packages/contracts/bff/modules/services.ts`
(`get`, `plan`, `apply`, screen-shaped, reusing the project view/plan/apply
schemas). Implement the BFF controller/service methods; the BFF resolves the
project behind the service and forwards the caller's credentials to
`svc-project`:

```ts
// apps/api/tier/bff/src/modules/services/services.controller.ts
@Implement(servicesContract.composeReview.get)
composeReviewGet() {
    return procedure(servicesContract.composeReview.get)
        .use(requireAuth())
        .use(accessDeferred('svc-project owns the compose review and decides access'))
        .effect(function* ({ input }) {
            const services = yield* ServicesService
            return yield* services.composeReviewGet(input.params.serviceId)
        })
}

// same shape for plan/apply, forwarding input.body.
```

The service method calls `svc-project`'s
`manifest.composeReview.get/plan/apply` with the resolved
`{ projectId, serviceId }` using the existing project client pattern.

### 6.2 `releases.policy.read/write`

The BFF contract is in `packages/contracts/bff/modules/releases.ts` (the
dashboard's release-policy editor and the create flow use it). Implement the BFF
methods:

```ts
// apps/api/tier/bff/src/modules/releases/controllers/releases.controller.ts
import { projectContract } from '@deployer/project-contracts'

@Implement(bffContract.releases.policy.read)
policyRead() {
    return procedure(bffContract.releases.policy.read)
        .use(requireAuth())
        .use(accessDelegated('svc-project owns the stored release policy'))
        .effect(function* ({ input }) {
            const releases = yield* ReleasesService
            return yield* releases.readReleasePolicy(
                input.params.projectId,
                input.params.serviceId
            )
        })
}
// write is the same with input.body.
```

```ts
// apps/api/tier/bff/src/modules/releases/services/releases.service.ts
readReleasePolicy(projectId: string, serviceId: string) {
    return Effect.gen(function* () {
        const clients = yield* ReleasesClientsPort
        const projects = clients.effectFor('project', projectContract)
        return yield* projects.manifest.releasePolicy.read({
            params: { projectId, serviceId },
        })
    })
}
// write forwards input as the body.
```

Until 6.1/6.2 land, the dashboard calls fail; the server-side gates and the
project endpoints are fully implemented.

## 7. Provider token contract (config-repo publish)

The config-repo pull/merge request path uses the first available token:

1. credentials embedded in `CONFIG_REPO_REMOTE_URL`
   (`https://x-access-token:<token>@github.com/org/repo.git`),
2. `CONFIG_REPO_PROVIDER_TOKEN`,
3. `GITHUB_TOKEN` / `GITLAB_TOKEN` / `GITEA_TOKEN` / `BITBUCKET_TOKEN`.

No token means the honest degraded path: commit + push + provider compare URL
(`ConfigPublishResult.pullRequestUrl` is the compare URL,
`pullRequestCreated: false`, warning logged). A present token with a failing
provider API is a typed failure, not a silent compare URL. Tokens are never
logged and are redacted from error messages.

## 8. Page-audit P0s on the release surface

These were folded in where B02 owns the file; the remaining call-site edits are
listed exactly.

### 8.1 `/services` bulk Redeploy omitted `environmentId`

B02 made the BFF trigger contract truthful:
`packages/contracts/bff/modules/releases.ts` `releaseTriggerInputSchema.environmentId`
is now **required** (it was optional with a false "omitted means production"
comment). The runtime already rejected an omission; it never defaulted to
production.

Required call-site edits (not owned):

- `apps/dashboard/src/domains/services-index/hooks.ts:410-417` — `useBulkRedeploy`
  must resolve the service's environment before triggering, e.g. read
  `services.environments` / the list row's default environment and pass
  `environmentId`. `ServiceRef` only carries `projectId`/`serviceId` today, so
  either extend it with the environment id from the list query or resolve it in
  `work`.
- `apps/cli/src/commands/client/deployments.service.ts:349` and
  `apps/cli/src/commands/client/services.service.ts:140` — when
  `options.environment` is undefined, resolve the service's default environment
  instead of omitting `environmentId` (or make `--environment` required).
- `apps/mcp/src/tools/writes.ts` — any `releases.trigger` call needs the same.
- Add a bulk-redeploy test next to `domains/services-index/hooks` proving every
  member is sent with an `environmentId` and that an unresolvable environment is
  reported per service, not swallowed. B02 added the contract-level regression
  test `apps/dashboard/src/domains/releases/release-trigger-contract.spec.ts`
  (omission rejected, explicit environment accepted).

B02's own callers are fixed: `domains/releases/hooks.ts` `useTriggerRelease`
requires `environmentId`, and `new-release-sheet.tsx` always sends it (the form
already validates the field).

### 8.2 Release-set rollback reported success before the deployments ran

The runtime's `deployment-release-set.service.ts` (~296-308) counted any created
rollback deployment — including `awaiting_approval`/`queued` — as restored, and
the mapper said `succeeded`. B02 changed the contract (`packages/contracts/bff/modules/releases.ts`):

- set status now includes `in_progress`;
- each `rolledBack` entry accepts
  `status: 'queued' | 'awaiting_approval' | 'running' | 'succeeded' | 'failed'`.

B02's console model (`domains/releases/release-set-models.ts`) now only says
"was rolled back" for `succeeded`; a missing state is "rollback started, not
confirmed", and queued/awaiting/running are worded as in progress.

Required runtime mapper edit (not owned): in
`apps/api/tier/runtime/src/modules/deployment/services/deployment-release-set.service.ts`
rollback, capture each created deployment's `status` and set:

- entry `status` from that deployment;
- set `status: 'in_progress'` while any entry is not terminal;
- `succeeded` only when every entry is `succeeded`;
- `partial`/`failed` from the failed list.

BFF mapper (`releases.service.ts`) must pass the per-entry status through. Add a
release-set rollback test asserting an `awaiting_approval` deployment yields
`in_progress`, not `succeeded`.

### 8.3 Release-detail header could submit the previous release id

`apps/dashboard/src/domains/releases/hooks.ts` `useRelease` no longer uses
`keepPreviousData`: the release id is the query identity, so navigating to a new
release shows the skeleton instead of the previous release while the new one
loads. Header actions cannot submit a stale id. No app-route change is needed.

## 9. Dashboard behavior changes (owned, requirement-cited)

- `apps/dashboard/src/app/(app)/releases/_components/new-release-sheet.tsx` and
  `apps/dashboard/src/app/(app)/services/[serviceId]/page.tsx` now read
  `services.composeReview.get`; they block a service with a known compose source
  when status is `pending`/`missing`/`unavailable` (fail closed). The service page
  reconstructs a legacy compose identity from `providerConfig.sourceUrl` +
  `builderConfig.composeFile` and offers the one-click first review.
- `domains/topology/components/compose-review.tsx` uses
  `services.composeReview.plan`/`apply`; the local snapshot is a cache only.
- `components/create-service/create-service-sheet.tsx` persists compose named
  volumes through `services.patchSettings` (`runtime.volumes`) and the drafted
  release policy through `releases.policy.write` after the service row exists. A
  policy-write failure throws (the row exists, the policy did not save); it is
  never swallowed.
- The server compose-review row and the queue gate are the authority; the
  localStorage snapshot is a cache/offline view only.
- The release-detail query no longer keeps the previous release while loading
  (§8.3), so header actions cannot submit a stale release id.

## 10. Degraded paths (deliberate)

- Event deploys that a release `rules` rule marks `preview` are refused with
  `release_preview_not_mapped` until the preview-run relay is wired to the
  release-policy evaluator; they are never silently turned into a production deploy.
- GitHub tag pushes can still be dropped by fleet's project deployment rules
  until §5 lands; runtime handles them correctly when relayed.
- A policy refusal inside a trigger source is recorded in
  `deployment_trigger_events` as `skipped`/`not_deployable:<sourceId>`; the
  precise `release_*` code is logged but not carried through the
  `toTriggerInput(): null` interface.
- `releases.rollback` is enforced for requested rollback queue jobs; automatic
  rollback still needs §4.3.
- Bind mounts in a compose import are not persisted (the import does not carry a
  host path); named and anonymous volumes are.
- Existing compose services have no server review row until someone opens the
  service and reviews it (the first accept creates the baseline). The queue gate
  is strict once a row exists; legacy services without a row follow the gate's
  documented legacy behavior (see the compose gate implementation).

## 11. Validation

Targeted tests run sequentially (all pass):

| Workspace | Command                                                                                                                        | Result         |
| --------- | ------------------------------------------------------------------------------------------------------------------------------ | -------------- |
| project   | 7 spec files (mirror, policy repository, manifest diff/service, publish, PR client, compose domain)                            | **83 passed**  |
| runtime   | 14 spec files (gate, all push/release sources, event-trigger ledger, deploy hook, queue gates, schedule plan/source/scheduler) | **131 passed** |
| dashboard | 5 spec files (volumes, compose source, compose server gate, release rules, release-set rollback model)                         | **66 passed**  |

Type gates (sequential):

| Workspace                    | Command                 | Result                                                                                                                                                                                                                                                  |
| ---------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/nest/schema`       | `bun check --no-script` | **pass** (108 files)                                                                                                                                                                                                                                    |
| `packages/contracts/project` | `bun check --no-script` | **pass** (163 files)                                                                                                                                                                                                                                    |
| `apps/api/tier/project`      | `bun check --no-script` | **pass** (483 files)                                                                                                                                                                                                                                    |
| `packages/contracts/bff`     | `bun check --no-script` | **1 pre-existing B01 error** in `modules/organizations.ts` (`organizationSwitchBodySchema` missing), not B02                                                                                                                                            |
| `apps/api/tier/runtime`      | `bun check --no-script` | **22 errors, none in B02 code**: 3 are `src/main.ts` unmet requirements from the not-yet-applied `DeploymentTriggerEventStore` provider (§3); the rest are B01 tenancy/egress WIP (`workload-egress`, `container-tenancy`, e2e fixtures, probe fixture) |
| `apps/dashboard`             | `bun check --no-script` | **4 errors, none in B02 code except the documented P0 call-site**: 3 B01 organizations files + `domains/services-index/hooks.ts:415` missing `environmentId` (§8.1, out of B02 ownership)                                                               |

`bun run build:types` was run for `@deployer/project-contracts` and
`@deployer/bff-contracts` so the app gates see the new fields.

The dev stack is running with watch; no `docker compose down`, no repo-wide
gates, no commits or pushes.
