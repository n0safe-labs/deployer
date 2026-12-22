# H07 integration — Delivery & configuration control plane

Bundle **H07** of the H-wave (`docs/feature-wave/H00-roadmap.md`): git-backed config-repository
operator surface, compose stack lifecycle manager, group-setting narrowing (`allow`) enforcement +
runtime seed, server-persisted service drafts, feature-flag scheduled changes + approvals/delegation.

Worktree `/Users/mathis/.local/share/opencode/worktree/hwave`, branch `hwave`, base `363c03050`.
No manager or worker committed or pushed. Product shared files listed below were **not** edited by
H07 workers; snippets are for primary. H06 concurrently edited identity/authz/access files in the
same worktree; those files were left untouched. H07 slots are `0348–0352`; **slot 0350 is unused**
(group-setting enforcement needed no schema change).

## Slots and tables claimed

| Slot | Migration                                                                                     | Change                                                                                                                                                                                     |
| ---- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0348 | `packages/schema/migrations/global/20261216014900_0348_config_repo_connections/migration.sql` | New table `config_repo_connections` (tenant-scoped provider connections; `access_token` encryptedText write-only; active-name partial unique; provider CHECK).                             |
| 0349 | `packages/schema/migrations/global/20261216015000_0349_compose_stack_lifecycle/migration.sql` | New tables `compose_stacks`, `compose_stack_operations` (ownership/status/op state, content hash, source metadata, actor/service outcomes, idempotency key + request fingerprint).         |
| 0350 | unused                                                                                        | Group-setting `allow` enforcement + runtime seed reused existing `group_settings` / `group_setting_allows`; no migration needed.                                                           |
| 0351 | `packages/schema/migrations/global/20261216015200_0351_service_drafts/migration.sql`          | Adds `services.state` (`active                                                                                                                                                             | draft`, default `active`), `services.revision`(default 1),`services.setup`jsonb,`services.created_by`FK user, checks`services_state_check`/`services_revision_check`, index `services_org_project_state_idx`. Defaults backfill existing rows active. |
| 0352 | `packages/schema/migrations/global/20261216015300_0352_feature_flag_schedules/migration.sql`  | New tables `feature_flag_schedules`, `feature_flag_change_approvals`, `feature_flag_approval_delegations` (status/check/FK/indexes, unique schedule+approver, delegation scope coherence). |

New migration specs:
`packages/schema/src/global/project/config-repo-connection.migration.spec.ts`,
`packages/schema/src/global/runtime/compose-stack-migration.spec.ts`,
`packages/schema/src/global/project/service-drafts-migration.spec.ts`,
`packages/schema/src/global/platform/feature-flag-schedules-migration.spec.ts`.
Drizzle mirrors live in `packages/schema/src/global/project/config-repo-connection.ts`,
`packages/schema/src/global/runtime/compose-stack.ts`, `packages/schema/src/global/project/deployment.ts`
(additive `services` columns), `packages/schema/src/global/platform/feature-flag.ts`.

## What is real

### 1. Git-backed config-repository operator surface

- Project `configRepo` contract/service/controller extended with tenant-scoped persisted connection
  procedures: `connections` (list active, token never returned), `connect` (real git clone/ensure +
  HEAD + fetch proof before insert; URL/provider validation; credential-embedded URL refused),
  `disconnect` (soft-deactivate; revision ledger kept). `ConfigRepoGitFactory` resolves the active
  tenant connection or falls back to env config; status/sync/publish outputs redact embedded
  credentials and never expose access tokens. Existing plan/apply/rollback/drift/history/managed/
  sync/publishPreview/publish behavior and planHash/previewHash/baseCommit idempotency preserved.
- New BFF `configRepo` contract module + module/service/controller exposing connections/connect/
  disconnect, status, drift, plan, apply, rollback, history, managed, sync, publishPreview, publish.
  Writes require platform `superAdmin|admin` in BFF **and** project service (`isPlatformAdmin`);
  reads require session + delegated access. Project typed errors
  (`ConfigRepoInvalid/Conflict/Forbidden/Unavailable/ConnectionNotFound/RevisionNotFound/Missing`)
  propagate unchanged; never a fake clean drift/plan.
- Dashboard `/settings/config-repo` page + pure model (`domains/config-repo/models`): connection
  connect/list/disconnect (token write-only), status (redacted remote, branch, trust, dirty),
  drift, plan/apply with full plan hash confirm, rollback confirm, publish preview/publish
  (push / pull-request, degraded compare URL when provider token absent), history, managed, sync.
- CLI `config-repo` commands: `status`, `connections`, `connect`, `disconnect`, `sync` (`pull`),
  `plan`, `drift`, `apply`, `rollback`, `history`, `publish-preview`, `publish`; confirmation for
  apply/rollback/publish (non-TTY refuses loudly), stale plan conflict maps to refresh hint;
  no tokens/secrets printed.

### 2. Compose stack lifecycle manager

- Runtime contract `docker.stacks` (new `stacks/contracts.ts` + `schemas.ts` + `errors.ts`,
  existing type-only `list.ts` kept): bounded `list`, `get`, `create`, `adopt`, `update`, `up`,
  `down`, `redeploy`, `status`, `logs` (bounded tail/excerpt), `operations`, `gitSync`. BFF
  `stacks` contract/module/controller/service wraps runtime contract, forwards exact inputs and
  `Idempotency-Key`/actor credentials, propagates typed errors.
- Runtime domain module `modules/docker/domains/stacks/`: tenant-scoped repository/store over
  `compose_stacks` + operations, pure rules (legal transitions matrix, one active running operation
  per stack, `rowVersion` optimistic conflict, hash validation, ownership classification, bounded
  logs/redaction), service (project access `owner|maintainer|deployer` write, `+member` read via
  `ProjectAccessService`; tenant org from request; actor + operation row persisted before acting;
  server idempotency key + request fingerprint replay/conflict).
- Compose adapter (`compose-stack.adapter.ts`) over existing `DockerEngine` + `ComposeRuntimeRunner`
    - `SwarmComposeRealizer`: writes persisted compose content into stack workspace
      `deployment-<stack.id>/<composePath>`, calls runner **once** per up/redeploy with synthetic
      `RuntimeExecutionInput` (project/env/compose path/profiles; env refs from environment, refs only
      persisted), inspects engine by ownership labels (`deployer.deployment_id`, compose project/service
      labels; adopted compose project label) to report per-service status/ids, refuses resources owned
      by another stack/deployment, down checks ownership then removes/stops owned resources, status/logs
      read engine with bounded output. Missing Docker engine / compose runner / workspace / ping failure
      is typed `compose_runtime_unavailable` naming dependency + manual path; partial outcome persists
      operation `partial`/`failed` + stack `degraded`/`failed` with succeeded/failed per-service results,
      retaining previous `deployed_hash`; never fabricates running/healthy. Git sync returns typed
      `compose_stack_git_sync_unsupported` naming provider + paste manual path (no fake content update).
- Dashboard `/stacks` and `/stacks/[stackId]` + domains/stacks model/hooks: list/detail, create,
  adopt, update, up/down/redeploy, status, bounded logs, operations; honest partial/unavailable
  display; link from `/import`; no polling.
- CLI `stacks` commands: list/show/status/up/down/redeploy/logs/operations/create/adopt/update/
  git-sync; destructive confirmations (`--yes` or TTY prompt; non-TTY refuses), no secret output.

### 3. Group-setting narrowing (`allow`) enforcement + runtime seed

- New pure validation module `apps/api/tier/project/src/modules/group/group-settings-validation/group-setting-allows.ts`:
  scope-aware effective allow intersection (unscoped + matching `envKind`; self-inclusive for value
  checks, parent-only for allow writes), values intersection order-preserving, range intersection
  `max(min)`/`min(max)`, allow write checks (key settable/narrowable, non-empty, range bounds,
  subset of parent chain, excludes enforced values), stored-value violation attribution. New typed
  errors `GroupSettingAllowViolationError` (`_tag: GroupSettingAllowViolation`, kind validation,
  publicData violation) codes `not_allowed`, `allow_widen`, `allow_empty`, `allow_kind_unsupported`,
  `not_narrowable`, `not_settable`, `allow_excludes_enforced`; `GroupSettingEnforcedError`
  (`_tag: GroupSettingEnforced`, kind conflict, publicData enforced) codes `enforced`,
  `merge_removes_enforced`.
- Contract additions in project group `settings.ts`/`index.ts`: `groupSettingAllowViolationSchema` /
  `GroupSettingAllowViolation`, `groupSettingEnforcedSchema` / `GroupSettingEnforced`,
  `groupSettingsViolationsSchema`, explain actions `narrowed`/`skip-excluded` + optional
  `allow`/`allowed`/`violations`, read view optional `allows`/`violations`, new
  `settings.violations` GET `/groups/{groupId}/settings/violations` (optional `envKind`). BFF groups
  re-exports/controller adds `settingsViolations` forwarding via `ProjectReadsPort`; project
  controller/service exposes `violations`.
- Service/repository: `GroupSettingsService.patch` pre-validates all proposed sets against lineage
  allows/enforced before any write; repository `patchSettings` applies atomically in one transaction
  (`setSetting`/`resetSetting` enforce ancestor allows + enforced checks, reset of enforced refused,
  `apply` validates allows/widening/enforced preservation); etag includes allows; explain/read return
  allows, allowed summary, violation payloads and consistent unscoped+env scoping. Rejected mutation
  leaves rows/etag unchanged.
- Runtime seed: `deployment.repository.ts` queries `groupSettingAllows` on group lineage and folds
  via new pure `group-setting-seed.ts` (unscoped + matching envKind intersection; enforced/nearest
  permitted candidate; excluded values omitted; service excluded values omitted and reported; no
  migration).
- Dashboard tree settings + server-backed panel: per-row `narrowing-control.tsx` limit choices
  constrained to ancestor allowed set with disabled option reasons naming limiting group, allow
  write/clear via existing `setAllow`/`clearAllow`/`toApply`/`allowProblem`, ladder narrowing rungs
    - `violations-panel.tsx` / `violations-view.ts` display, group-settings explain allows/violations
      and `settings.violations` hook; no polling; copy in local `.ts` modules.

### 4. Server-persisted service drafts

- Schema 0351: `services.state='draft'`, `revision`, `setup` (`{unmet,intent}`), `created_by`.
  Project contract: create accepts optional `draft` setup (server forces state draft, strips direct
  state/revision/setup/createdBy write fields from create/update), list filter `state eq|in`, new
  `service.drafts` router (`list` GET `/services/drafts`, `update` PATCH `/services/drafts/{id}`,
  `publish` POST `/services/drafts/{id}/publish`, `discard` DELETE `/services/drafts/{id}`,
  `adoptLegacy` POST `/services/drafts/adopt-legacy`). Typed 409 error payloads `DRAFT_CONFLICT`
  (`code: draft_conflict`, draftId, currentRevision, reason) and `DRAFT_NOT_READY`
  (`code: draft_not_ready`, unmet).
- Project service/repository: server draft list scoped to accessible projects/tenant; create draft
  persists owner/setup/revision 1 and is not deployable; update/publish/discard conditional on
  `state='draft' AND revision=expected` atomic returns typed conflict with currentRevision; publish
  refuses non-empty `setup.unmet` / invalid config (`DRAFT_NOT_READY`/validation), flips atomically
  to active, clears setup, bumps revision, records activity/config revision; discard atomic deletes
  only draft at expected revision and cleans child rows (settings, ports, links, bindings,
  dependencies, env links, compose reviews, etc.); `adoptLegacy` converts active legacy local-draft
  service to draft at expected revision (audit). Server deploy guard added in runtime seed
  (`assertServiceDeployable`): `getRuntimeConfigurationSeed` selects `services.state` and throws
  typed `RuntimeInvalid` (`Service is a draft; publish it before deploying.`) for drafts, blocking
  deployment/trigger/queue/scale seed paths; `findServiceDeployHook` selects `state` for follow-up
  hook gate. (Follow-up suggestion below: explicit `DeploymentRefused({code:'service_draft'})` in
  deployment.service/deploy-hook/queue worker after ownership separation; current seed guard blocks
  all callers.)
- BFF service schemas/mappers/read/write + services drafts contract/controller: draft create skips
  `hasServiceSource` only when `draft` payload present, forwards through project create + group
  move, maps state/revision/setup/createdBy on list/detail; draft procedures forward exact inputs
  and propagate typed conflicts.
- Dashboard: create-service flow sends `draft:{unmet,intent}` for project-backed drafts (no
  `markDraft`), keeps localStorage only for project-less fallback; `DraftNotice` reads server
  state/setup/revision, shows persisted-draft readiness, Publish/Discard with `expectedRevision`,
  conflict UI reloads latest on `draft_conflict`; legacy localStorage drafts migrate via
  `adoptLegacy` only after server ack (no data loss on failure/conflict); service list/detail show
  Draft badge and disable deploy/redeploy/resume actions; pure models/specs for conflict, migration,
  create payload.
- CLI `service-drafts list|update|publish|discard` (revision required; conflict hint; discard
  confirmation `--yes`/TTY).

### 5. Feature-flag scheduled changes + approvals/delegation

- Schema 0352: `feature_flag_schedules` (status `pending_approval|approved|applied|rejected|
cancelled|refused`, snapshot flag scope + base rowVersion, `patch` JSON, scheduledFor, approval/
  apply/cancel/failure fields, timestamps), `feature_flag_change_approvals` (unique schedule+
  approver, decision approved/rejected, reason, optional delegation FK), `feature_flag_approval_
delegations` (org-wide or exact flag scope, delegate/delegator, starts/expires, revoke, checks).
- Contract `flags.ts` additive: schedule create/list, approve, reject (reason required), cancel,
  listDue (GET `/flags/schedules/due`), delegation list/create/revoke; custom 409 domain errors
  `flag_change_pending_approval` and `flag_schedule_conflict` with payload extending standard error
    - `reason`; exported symbols prefixed `featureFlag…`.
- BFF repository/service/controller/worker: tenant-scoped HTTP paths via `currentOrganizationId()`;
  background due path uses explicit `organizationId` from each schedule (no request ALS), transaction
  `FOR UPDATE SKIP LOCKED`/conditional status transitions, per-row isolation. `schedule` validates
  future time against injected clock, current rowVersion, merged patch validity, stores snapshot
  pending_approval. Approve/reject require pending_approval, self-approval refused, authority =
  fresh platform `superAdmin|admin` user OR active non-revoked/non-expired delegation whose
  delegator is still admin and delegate is org member (org-wide or matching flag), double decision
  idempotent via unique (schedule, approver). Cancel only pending/approved terminal conflict.
  Delegation create validates admin delegator, known org-member non-self delegate, expiry future,
  tenant flag; no flag write authority granted. Scheduler service uses lifecycle `ServiceLifecycle`
    - `Schedule.spaced` (no polling loops/setInterval), injected clock/tick/batch; due `pending_approval`
      stays pending with typed `flag_change_pending_approval`; unauthorized due after role/delegation loss
      marked `refused` with `flag_change_pending_approval` and never writes; stale rowVersion/scope
      change/deleted/invalid merged patch marked `refused` with `flag_schedule_conflict` and never
      writes; applied path updates flag `row_version+1`, appends `feature_flag_events`
      (`eventActionFor(before,after)`), marks schedule applied in same transaction. HTTP mutations audit
      via existing central interceptor or explicit `recordQuietly`; background apply/refuse guarded by
      `PlatformAuditService.recordQuietly` (ids/statuses only).
- Dashboard `/settings/flags` extends with schedule creation (patch fields, scheduledFor, rowVersion),
  schedule list approve/reject/cancel with `flag_change_pending_approval`/`flag_schedule_conflict`
  conflict display, due view, delegation list/create/revoke; pure models/specs; no polling.
- CLI `flags list [--due]`, `schedule`, `approve`, `reject`, `cancel`, `delegations list/create/
revoke`; typed errors surfaced; no secret/patch values printed.

## Shared-file integration snippets (NOT applied — primary-owned)

### 1. Schema ownership, barrels, service barrels

`packages/schema/src/ownership/table-ownership.ts` — add in the matching ownership sections:

```ts
    // H07: tenant config-repository connections
    config_repo_connections: 'project',
    // H07: compose stack lifecycle
    compose_stacks: 'runtime',
    compose_stack_operations: 'runtime',
    // H07: scheduled flag changes, approval decisions and delegations
    feature_flag_schedules: 'bff',
    feature_flag_change_approvals: 'bff',
    feature_flag_approval_delegations: 'bff',
```

`packages/schema/src/global/project/index.ts`:

```ts
export * from './config-repo-connection'
```

`packages/schema/src/global/runtime/index.ts`:

```ts
export * from './compose-stack'
```

No other schema barrel edit is needed: `feature-flag.ts` is already exported by
`global/platform/index.ts`; `services` columns stay in already-exported `global/project/deployment.ts`;
`packages/schema` wildcard exports cover `@deployer/schema/global/project/config-repo-connection` and
`@deployer/schema/global/runtime/compose-stack`.

### 2. Contracts barrels

`packages/contracts/runtime/modules/docker/index.ts`:

```ts
import { composeStacksContract } from './stacks/contracts'

// inside dockerContract.router({...})
        stacks: composeStacksContract,
// exports
export { composeStacksContract } from './stacks/contracts'
export * from './stacks'
```

`packages/contracts/runtime/index.ts` already `export * from './modules/docker'` and types
`docker: typeof dockerContract`; no root edit needed.

`packages/contracts/bff/index.ts` — imports/shape/router/exports:

```ts
import { bffConfigRepoContract } from './modules/config-repo/config-repo'
import { bffStacksContract } from './modules/containers/stacks'

// BffContractShape
    configRepo: typeof bffConfigRepoContract
    stacks: typeof bffStacksContract

// bffContract = oc.router({...})
    configRepo: bffConfigRepoContract,
    stacks: bffStacksContract,

// export section
export * from './modules/config-repo/config-repo'
export * from './modules/containers/stacks'
```

`packages/contracts/bff/package.json` (optional explicit subpath map / pkg-build entry; wildcard
`./*` resolves source but primary may add for declarations/build):

```json
        "./modules/config-repo/*": {
            "types": "./dist/types/modules/config-repo/*.d.ts",
            "import": "./modules/config-repo/*.ts",
            "default": "./modules/config-repo/*.ts"
        },
        "./modules/containers/stacks": {
            "types": "./dist/types/modules/containers/stacks.d.ts",
            "import": "./modules/containers/stacks.ts",
            "default": "./modules/containers/stacks.ts"
        }
```

Optional `packages/contracts/bff/pkg-build.config.ts` entries:
`'modules/config-repo/config-repo.ts'`, `'modules/containers/stacks.ts'`.
Existing `flags`/`groups`/`services` barrels already export extended modules; drafts are mounted on
existing `servicesContract` and root BFF contract barrel already re-exports it.

### 3. App module registrations

`apps/api/tier/bff/src/bff.module.ts`:

```ts
import { ConfigRepoModule } from './modules/config-repo/config-repo.module'
import { StacksModule } from './modules/stacks/stacks.module'
// add to imports array next to existing modules
        ConfigRepoModule,
        StacksModule,
```

`FlagsModule`, `GroupsModule`, `ServicesModule`, `ProjectsModule` are already imported/registered;
new flags lifecycle service/providers are registered feature-locally in
`apps/api/tier/bff/src/modules/flags/flags.module.ts` (`PlatformAuditModule`,
`FeatureFlagScheduleRepository`, `FeatureFlagScheduleService`, `FeatureFlagScheduleScheduler`,
`serviceLifecycle(FeatureFlagScheduleScheduler)`).

Project `apps/api/tier/project/src/app.module.ts` already imports `ConfigRepoModule` and
`ServiceDomainModule`; `ServiceDraftsController` is registered feature-locally in
`apps/api/tier/project/src/modules/service/service.module.ts`.

Runtime `apps/api/tier/runtime/src/modules/docker/docker.module.ts`:

```ts
import { DockerStacksModule } from './domains/stacks/docker-stacks.module'
// imports array
            DockerStacksModule,
// exports array
            DockerStacksModule,
```

`apps/api/tier/runtime/src/modules/runners/runners.module.ts` — add runner exports required by the
compose adapter:

```ts
// exports array additions
        ComposeRuntimeRunner,
        SwarmComposeRealizer,
```

`DockerStacksModule` imports `RunnersDomainModule`, `CoreDockerModule`, `ProjectCoreModule`,
`RuntimeDatabaseModule`, `DockerRepositoriesModule`; `RuntimeServiceModule` already imports
`DockerDomainModule`. If runner provider is not visible, adapter returns typed
`compose_runtime_unavailable` naming `docker compose runner (ComposeRuntimeRunner)` — primary should
apply the runner exports so live compose execution is available.

### 4. Dashboard routes, settings-areas, nav, copy

Run generator (preferred):
`cd apps/dashboard && bun --bun scripts/run-declarative-routing.ts build`.
Expected generated snippets in `apps/dashboard/src/routes/index.ts`:

```ts
import * as SettingsConfigRepoRoute from '@/app/(app)/settings/config-repo/route.info'
import * as StacksRoute from '@/app/(app)/stacks/route.info'
import * as StacksStackIdRoute from '@/app/(app)/stacks/[stackId]/route.info'

export const SettingsConfigRepo = makeRoute(
    '/settings/config-repo',
    { ...defaultInfo, ...SettingsConfigRepoRoute.Route },
    {
        page: SettingsConfigRepoRoute.page,
        layout: SettingsConfigRepoRoute.layout,
    }
)
export const Stacks = makeRoute(
    '/stacks',
    { ...defaultInfo, ...StacksRoute.Route },
    { page: StacksRoute.page, layout: StacksRoute.layout }
)
export const StacksStackId = makeRoute(
    '/stacks/[stackId]',
    { ...defaultInfo, ...StacksStackIdRoute.Route },
    {
        page: StacksStackIdRoute.page,
        layout: StacksStackIdRoute.layout,
    }
)
```

`apps/dashboard/src/app/(app)/settings/settings-areas.ts` add `SettingsConfigRepo` to `@/routes`
import and a `platform` group entry:

```ts
    {
        href: SettingsConfigRepo(),
        title: 'Config repo',
        description:
            'Connect the tenant configuration repository, review drift and plans, and publish configuration files.',
        icon: Plug,
        group: 'platform',
    },
```

`apps/dashboard/src/lib/nav/nav.ts` add `SettingsConfigRepo` import and deep link:

```ts
    {
        groupKey: 'deep.group.settings',
        href: SettingsConfigRepo(),
        labelKey: 'deep.configRepo',
        icon: Plug,
        descriptionKey: 'deep.configRepo.description',
        keywords: ['git', 'config', 'repository', 'publish', 'drift'],
    },
```

Add `deep.configRepo` / `deep.configRepo.description` to
`apps/dashboard/src/i18n/messages/en.ts` + `de.ts` (placeholders matched). Optional Fleet tab in
`apps/dashboard/src/app/(app)/fleet/_components/fleet-tabs.tsx`:
`{ href: Stacks(), label: 'Stacks' }` (or nav entry; no settings/areas change needed for `/stacks`).

Copy policy: all new dashboard visible copy lives in local `.ts` copy modules
(`domains/config-repo/models/config-repo-model.ts`, `domains/stacks/copy.ts`,
`domains/flags/models/schedules-copy.ts`, `domains/services/copy.ts`,
`domains/tree/components/settings/narrowing-copy.ts`, `domains/group-settings/copy.ts`); no
`literal-allowlist` additions. **Stale allowlist entries to delete** (literal allowlist is
shared primary-owned; coverage spec currently fails only on stale entries):
`apps/dashboard/src/domains/tree/components/setup/draft-notice.tsx` entries `"Draft"`,
`"Drafts are saved in this browser only"`, `"Everything it needed is in place now."`,
`"Finish setup"`, `"Finish setup to make it a normal service."`,
`"It will not run until the setup above is finished."`, `"Preview"`,
`"This service cannot deploy yet"`; plus concurrent H06 stale entry in
`apps/dashboard/src/app/(app)/access/keys/page.tsx` (`"Rotate the API key ${rotating?.name ?? ''}?"`).
After deletion run `bun --bun apps/dashboard/scripts/regen-literal-allowlist.ts` if needed and
`bun --bun vitest run src/i18n/messages/coverage.spec.ts` in `apps/dashboard`.

### 5. Platform audit explicit-recorded paths

`apps/api/tier/bff/src/modules/platform-audit/platform-audit.mapper.ts` — the flags schedule/
delegation service writes named audit rows; add these paths to `isExplicitlyRecorded` so one
request produces one row (background scheduler writes separate system rows):

```ts
if (upper === 'POST' && /^\/flags\/[^/]+\/schedules$/.test(normalized))
    return true
if (
    upper === 'POST' &&
    /^\/flags\/schedules\/[^/]+\/(?:approve|reject|cancel)$/.test(normalized)
)
    return true
if (upper === 'POST' && normalized === '/flags/delegations') return true
if (upper === 'DELETE' && /^\/flags\/delegations\/[^/]+$/.test(normalized))
    return true
```

### 6. CLI registrations

`apps/cli/src/commands/client/client-commands.module.ts` — import and add to providers (preserve
concurrent H06 providers):

```ts
import {
    ConfigRepoApplyCommand,
    ConfigRepoCommand,
    ConfigRepoConnectionsCommand,
    ConfigRepoConnectCommand,
    ConfigRepoDisconnectCommand,
    ConfigRepoDriftCommand,
    ConfigRepoHistoryCommand,
    ConfigRepoPlanCommand,
    ConfigRepoPublishCommand,
    ConfigRepoPullCommand,
    ConfigRepoRollbackCommand,
    ConfigRepoStatusCommand,
} from './config-repo/config-repo.command'
import {
    StacksCommand,
    StacksListCommand,
    StacksShowCommand,
    StacksStatusCommand,
    StacksUpCommand,
    StacksDownCommand,
    StacksRedeployCommand,
    StacksLogsCommand,
    StacksOperationsCommand,
    StacksCreateCommand,
    StacksAdoptCommand,
    StacksUpdateCommand,
    StacksGitSyncCommand,
} from './stacks/stacks.command'
import {
    FlagsApproveCommand,
    FlagsCancelCommand,
    FlagsCommand,
    FlagsDelegationsCommand,
    FlagsDelegationsCreateCommand,
    FlagsDelegationsListCommand,
    FlagsDelegationsRevokeCommand,
    FlagsListCommand,
    FlagsRejectCommand,
    FlagsScheduleCommand,
} from './flags/flags.command'
import {
    ServiceDraftsCommand,
    ServiceDraftsListCommand,
    ServiceDraftsUpdateCommand,
    ServiceDraftsPublishCommand,
    ServiceDraftsDiscardCommand,
} from './service-drafts/service-drafts.command'
```

Add all those command classes to `ClientCommandsModule` `providers`.

`apps/cli/src/client/client-services.module.ts`:

```ts
import { ConfigRepoCommandService } from '../commands/client/config-repo/config-repo.service'
import { StacksCommandService } from '../commands/client/stacks/stacks.service'
import { FlagsCommandService } from '../commands/client/flags/flags.service'
import { ServiceDraftsCommandService } from '../commands/client/service-drafts/service-drafts.service'

// providers
            { provide: ConfigRepoCommandService, useClass: ConfigRepoCommandService.live },
            { provide: StacksCommandService, useClass: StacksCommandService.live },
            { provide: FlagsCommandService, useClass: FlagsCommandService.live },
            { provide: ServiceDraftsCommandService, useClass: ServiceDraftsCommandService.live },
// exports
            ConfigRepoCommandService,
            StacksCommandService,
            FlagsCommandService,
            ServiceDraftsCommandService,
```

### 7. OpenAPI snapshot / SDK / docs regeneration

Primary regenerates after shared snippets: BFF OpenAPI snapshot
(`bun --bun scripts/generate-openapi.ts` + check), `packages/sdk` generated types/client and API
reference (`bun --cwd packages/sdk run sdk:generate`, `bun --cwd packages/sdk run docs:api`),
protocol OpenAPI/JSON schema if runtime docker contract bundle is included, and dashboard route
generation + literal allowlist. New/changed surface: BFF `configRepo.*`, `stacks.*`, `flags.*`
schedule/approval/delegation procedures, `services.drafts.*`, `groups.settings.violations` + additive
read/explain fields, `services` create `draft` + state/revision/setup/createdBy, project
`configRepo.connections/connect/disconnect`, runtime `docker.stacks.*`. Before SDK regen CLI
feature files use contract-derived/structural types where generated SDK does not yet expose leaves.

## Typed refusals, degraded paths, external dependencies

- **Config repo**: invalid URL/provider/embedded credential → `ConfigRepoInvalid`; duplicate active
  name/stale plan/preview/base hash → `ConfigRepoConflict`; non-operator → `ConfigRepoForbidden`;
  unreachable/credentials/missing git binary → `ConfigRepoUnavailable` naming provider + manual path
  (write-only token or server SSH/git credential helper); cross-tenant disconnect/unknown →
  `ConfigRepoConnectionNotFound`; key missing → `ConfigRepoConnectionNotFound`/revision not found.
  External deps: git binary, remote networks, optional provider API token for real PR creation
  (otherwise degraded compare URL; never fake PR created). Tokens write-only, never returned/logged.
- **Compose stacks**: missing/unping Docker engine, absent `ComposeRuntimeRunner`/`DockerEngine`,
  missing workspace → `compose_runtime_unavailable` (424 dependency_missing, naming dependency + manual
  path); partial compose outcome → persisted operation `partial`/`failed` + stack `degraded`/`failed`
  payload `compose_stack_partial_failure`; ownership collision/foreign labels → 409
  `compose_stack_ownership_conflict`; git sync unsupported provider → 400
  `compose_stack_git_sync_unsupported` naming provider + paste manual path; same idempotency key
  different request → 409 `compose_stack_idempotency_conflict`; cross-tenant/unknown →
  `RuntimeNotFound`/`RuntimeForbidden`; stale rowVersion/active op → `RuntimeConflict`/`RuntimeInvalid`.
  External deps: Docker engine/CLI/runner, workspace filesystem, provider git sync (not implemented
  for providers without real path). No fake statuses/zero.
- **Group allow**: rejected writes return typed `GroupSettingAllowViolation` / `GroupSettingEnforced`
  (`not_allowed`, `allow_widen`, `allow_empty`, `allow_kind_unsupported`, `not_narrowable`,
  `not_settable`, `allow_excludes_enforced`, `enforced`, `merge_removes_enforced`) with structured
  payloads in read/explain/violations; rejected patch leaves all rows/etag unchanged; runtime seed
  omits excluded values and reports exclusions (no migration).
- **Drafts**: stale/non-draft/publish race → 409 `DRAFT_CONFLICT` (`code: draft_conflict`,
  `currentRevision`); publish with unmet blockers/source invalid → 409 `DRAFT_NOT_READY`; runtime
  seed draft guard → typed `RuntimeInvalid` reason naming publish requirement; cross-tenant/unknown
  hidden via `ResourceNotFound` / project/service access; legacy local-only project-less drafts stay
  browser fallback labeled browser-only; legacy adopt conflicts typed. Existing active service cannot
  be written through draft update; discard cleanup is draft-only.
- **Flags**: unauthorized approve/reject/due apply → typed `flag_change_pending_approval`; stale
  target rowVersion/scope mismatch/deleted/invalid schedule patch → typed `flag_schedule_conflict`;
  due unauthorized leaves schedule refused/pending (pending_approval stays pending, authority loss
  refused) and never applies flag/event; duplicate approver idempotent; self-approval refused;
  delegation org-wide/flag-scoped only and requires live delegator admin + org member; no flag write
  authority from delegation; background audit writes system actor rows, no patch/secret values;
  scheduler uses persisted due table + row locks/lifecycle spaced tick (no polling loop). No external
  dependency; injected clock default real.

## Known follow-ups / primary notes

1. Apply all shared snippets in §§1–7 and regenerate generated artifacts/allowlist; merge concurrent
   H06 edits in `packages/schema/src/ownership/table-ownership.ts`,
   `apps/api/tier/bff/src/bff.module.ts`, CLI registration modules, and `apps/dashboard/src/i18n/*`
   (do not revert H06).
2. Runtime deploy gate follow-up (out of H07 ownership; seed guard already blocks all
   `getRuntimeConfigurationSeed` callers): add explicit `'service_draft'` to
   `DeploymentRefusalCode` in `apps/api/tier/runtime/src/core/runtime.errors.ts` and
   `DeploymentRefused({ code: 'service_draft', reason: 'This service is a draft. Publish it before deploying.' })`
   in `resolveDeploymentAttempt` after seed null check; deploy-hook service check
   `findServiceDeployHook().state === 'draft'`; queue worker re-check seed state; optional
   schedule-runner/deploy-scale guards. Until primary applies, seed guard is authoritative for
   deployment paths.
3. Legacy draft `adoptLegacy` intentionally does not verify deployment history; add guard if product
   wants active-with-deployments legacy rows kept active.
4. BFF `http-surface.spec.ts` currently reports extra served routes for `configRepo`/`stacks` until
   BFF contract barrel snippet §2 is applied; BFF `authz-declarations.spec.ts` currently fails suite
   load on concurrent H08 `monitoring` controller missing `@deployer/bff-contracts/modules/monitors`
   (pre-existing/unrelated). Project `contract-surface.spec.ts`/`authz-declarations.spec.ts` are green
   after H07 fixes (configRepo 17, group 22, drafts paths).
5. Workspace packages lack built `dist` in this concurrent worktree; package-local vitest resolution
   for `@deployer/auth`/`@deployer/orpc-utils` needed workspace-source alias temp config (not committed).
   Primary should rebuild workspace packages (`packages/schema`, `packages/contracts/*`) before final
   type/build gates (do not run tsc/build per worker resource rules).

## Validation actually run (targeted only)

All commands scoped to H07 specs; no root-wide builds, no `tsc`, no `bun lint`, no root-wide
format, no `bun install`. Scoped `bun check --no-script --no-follow-imports` run once on
the new schema table file (`packages/schema/src/global/project/config-repo-connection.ts`) →
`✓ No type errors in 1 file`; broader workspace `bun check --no-script` not run because shared
contract barrels/package dist integration is primary-owned and files fail resolution until snippets
applied (per H00 resource rules tsc/build avoided). Workers ran `bun fmt` only on touched files.

- Schema migrations: `cd packages/schema && bun --bun vitest run --config <temp workspace-source config> src/global-migrations.spec.ts src/global/project/config-repo-connection.migration.spec.ts src/global/runtime/compose-stack-migration.spec.ts src/global/project/service-drafts-migration.spec.ts src/global/platform/feature-flag-schedules-migration.spec.ts` → **5 files / 17 passed**.
- Contracts: workspace-source config `vitest run` over `packages/contracts/project/modules/{config-repo/index,group/settings,group/index,service/drafts/drafts}.spec.ts`, `packages/contracts/bff/modules/{config-repo/config-repo,config/flags,containers/stacks,services/drafts}.spec.ts` → **8 files / 33 passed**.
- Runtime: `cd apps/api/tier/runtime && bun --bun vitest run src/modules/docker/domains/stacks/compose-stack.{rules,service,adapter,controller}.spec.ts src/modules/deployment/repositories/{group-setting-seed,service-draft-gate,deployment.repository}.spec.ts` → **7 files / 52 passed** (deployment.repository.spec 19, stacks 22, seed 11 combined).
- Project: `cd apps/api/tier/project && bun --bun vitest run` over 17 H07 specs (config-repo 8, group 4, service drafts/service/controller 3, authz-declarations, contract-surface) → **17 files / 128 passed**.
- BFF: `cd apps/api/tier/bff && bun --bun vitest run` over 9 H07 specs (flags 4, config-repo 2, stacks 2, project service-drafts 1) → **9 files / 58 passed**; `src/authz-declarations.spec.ts` suite load failed on concurrent H08 `monitoring` missing `@deployer/bff-contracts/modules/monitors` (not H07); `http-surface.spec.ts` expected extra configRepo/stacks routes pending shared BFF barrel snippet + pre-existing storage-bucket gaps (not H07). Earlier pre-integration BFF authz-declarations run passed 16 tests.
- Dashboard: `cd apps/dashboard && bun --bun vitest run` over 13 H07 domain/model specs → **13 files / 117 passed**. i18n `coverage.spec.ts`: **5 passed / 1 failed** only stale literal-allowlist entries (8 H07 draft-notice + concurrent H06 access-keys entry), zero unlisted literals.
- CLI: `bun --bun vitest run --config <temp workspace-source config>` over config-repo, stacks, flags, service-drafts specs → **4 files / 28 passed**.
- Worker targeted runs also passed: migration specs individually (0348/0349/0351/0352), contracts individual, project authz/contract surface, runtime stack/adapter/controller, BFF feature/controller specs, dashboard model specs, CLI specs. Exact commands and outputs are in worker reports; no whole-workspace test suite run.
