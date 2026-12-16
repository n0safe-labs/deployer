# G07 integration — Git, release, declarative, search, templates

Bundle **G07** of the feature wave. Worktree `/Users/mathis/.local/share/opencode/worktree/gwave`, branch
`gwave`. No manager or worker committed or pushed. Shared files listed below were not edited by workers.

## Slots and tables claimed

- **0298** `packages/schema/migrations/global/20261216005900_0298_template_marketplace_trust/migration.sql`
  extends `template_verifications` (`mode` `install-shape|deploy-smoke`, `deployment_id`,
  `smoke_service_id`, `dependency`, `finished_at`, status CHECK `passed|failed|refused`, index
  `template_verifications_mode_status_idx`) and adds `template_registry_sources`,
  `template_registry_events`, `template_rollouts`.
- **0299** `packages/schema/migrations/global/20261216010000_0299_release_workflow_controls/migration.sql`
  adds `deployment_retry_policies` and seeds `deploy-default` and `health-check-monitor` idempotently
  (`ON CONFLICT ("id") DO NOTHING`).
- **0300** intentionally unused.
- **0301** `packages/schema/migrations/global/20261216010200_0301_group_tree_version/migration.sql`
  adds `groups.version integer NOT NULL DEFAULT 1` + `groups_version_check CHECK (version >= 1)`.
- **0302** `packages/schema/migrations/global/20261216010300_0302_saved_view_organization_scope/migration.sql`
  adds `saved_views.organization_id` (FK `saved_views_organization_id_fk`), three-branch coherence
  checks `saved_views_scope_check` / `saved_views_scope_project_check`, partial unique
  `saved_views_organization_screen_name_uidx (organization_id, screen, name) WHERE scope = 'organization'`
  and index `saved_views_organization_screen_idx`.
- Existing ownership entries: `template_verifications: 'project'`, `saved_views: 'bff'`. New tables need
  ownership/service-barrel entries (section 3). No existing migration edited; no meta journal edited.

## What is real

### 1. Git consolidation and Bitbucket/Gitea parity

- `/previews/connections` is the single git-connection source for source picker, repo/branch browse,
  and service creation. Connection view exposes nullable `legacyAppId`; BFF project service create
  accepts optional `provider` (`github|gitlab|bitbucket|gitea`, defaults `github` → `providerId`).
- BFF legacy integrations list/get include Bitbucket accounts and all four provider
  `notChecked`/`denied` enums; detail carries `bitbucketAccount`. Legacy detail pages render real
  Bitbucket/Gitea panels; capability/hook/sheet CRUD added. Default `/settings/integrations` redirects
  to `/settings/integrations/git`; legacy app/callback routes remain.
- Source model handles `bitbucket`/`gitea` kinds (`connectionRequired: true`), Gitea repository URLs from
  connection `baseUrl`, provider-aware refusal labels. Compose picker browses all connections; reading a
  compose file from a repo remains GitHub-only (typed refusal naming provider, paste fallback).
- Unified webhook registration and repo/branch browse work for all four providers via existing fleet
  clients/registry. Tenant scope is enforced in fleet/BFF services.

### 2. Release workflow controls

- Approvals: runtime computes caller-specific `canApprove` (role, platform operator, allow-list/delegations,
  sole-project-member self-approval, pending, no prior vote); detail/pending approvals carry required
  `canApprove`; dashboard enables approve from it with sole-member copy; non-sole requester stays refused.
- Release policy settings panel mounted on service settings; reuses shared editor, adds rollback controls,
  sends `expectedVersion`, detects version conflict and reloads latest.
- Queue: `releases.concurrency` mirrored in release policy (`allow` bypasses semaphore, `queue` keeps
  1-per-service, `cancel` cancels other queued same-service jobs on enqueue). Worker per-project
  semaphore resolves saved `maxConcurrentDeployments` via `DeploymentService.getProjectConcurrencyLimit`.
- Persisted retry policy table + repository/service (`deployment-queue-policy/**`) with revision optimistic
  concurrency; list/resolve/update exposed on lifecycle; typed `RuntimeNotFound`/`RuntimeConflict`;
  enqueue/fail paths use persisted `maxAttempts`/backoff. Dashboard queue page edits policy and displays
  per-project limits (link to project settings).
- Build resources metadata: `buildResources` (`timeoutSeconds`, `cpuCores`, `memoryMiB`) in runner config;
  BFF service-build save/read accepts `timeoutMinutes`/`buildCpu`/`buildMemoryMiB`, merges with stored
  values; timeout enforced by artifact builder, limits recorded in `build_attempts.metadata.buildLimits`;
  attempt detail displays them.
- Platform-role gate on runtime write procedure (`requireAuth` + `accessDeferred` + `requirePlatformRole`)
  and BFF `requireAuth` + delegated access.

### 3. Declarative deploy and environment parity

- `DeclarativePlanPanel` adds YAML/JSON editor, parse diagnostics, optional environment, plan diff report
  (summary/counts/names/field names/secret refs only — never resolved config, change values or secrets),
  confirmation with full plan hash, apply with `expectedPlanHash`; disabled on parse errors, stale plan,
  noop, summary errors, or issues; stale-hash conflict clears plan and demands fresh Plan.
- Environment clone parity: “Start from production” enabled (`copyFromProduction`) copying
  `PRODUCTION_COPY_KEYS` placement/domains/runtime-placement rows to target env kind, skipping existing
  `(nodeId,key,envKind)`, preserving enforcement, never copying variables/secrets/data/instances.
  Project service environment create/update/clone and declarative clone carry `networkConfig`,
  `resourceLimits`, `previewSettings`; clone still drops runtime `metadata`.
- `groups.version` exposed as tree optimistic token; all tree mutations bump root version; `apply`
  checks/bumps atomically via conditional UPDATE and returns typed `ProjectConflict` on stale version.
  Iterative `validateGroupTree` (cycle/missing parent/depth) maps to `ProjectInvalid`; seen guards added
  to ancestor walks. Dashboard captures version in `fromView`, sends `expectedVersion`, adopts returned
  tree, reverts/resolves on conflict.
- Setting-origins popovers for service and group settings use explain queries; group explain accepts
  optional `envKind` forward-compatible (undefined → unscoped); secret row values stripped display-side.

### 4. Unified search and saved views

- Search extends kinds to `project, service, release, database, domain, incident, schedule, preview,
runbook, template`; query accepts optional `kind`, `projectId`, `offset`, `limit` (legacy
  `q`+`limitPerKind` behavior preserved; offset/limit opts into globally ranked pagination, default 20).
- Tenant/role scoping: schedules follow service visibility; previews follow project
  `READ_PROJECT_ROLES` with platformOperator bypass; runbooks platform-operator-only, tenant-scoped,
  fail closed; templates are global `is_system = true` authenticated read. Unreadable/cross-tenant
  `projectId` yields zero results (no oracle).
- Saved views add `organization` scope, new screens `databases, storage, builds, previews, requests,
schedules, inbox` with allowlisted filter keys (pagination excluded), output `organizationId`.
  Organization scope forbids `projectId`, derives active tenant server-side (`currentOrganizationId()`),
  requires membership (`SavedViewOrganizationForbiddenError` forbidden); cross-tenant/non-member rows
  hidden as not-found; existing user/project sharing preserved.
- Dashboard adds `/search` page (URL state `q`, `kind`, `project`, `offset`, `limit`, pagination) and wires
  `SavedViewControls` into databases, storage, builds, previews, requests, inbox, schedules overview
  (existing services/releases/incidents/logs/audit wiring intact).

### 5. Template marketplace trust and rollout

- Registry sources CRUD, events, sync (global `fetch`, 10s timeout), Ed25519 manifest publish/verify
  (`TEMPLATE_REGISTRY_SIGNING_KEY` PKCS8 PEM or base64 seed; never stored/returned; source public key +
  SHA-256 SPKI fingerprint). Missing/bad keys, network/HTTP failures, bad signatures produce typed
  refusals and persisted `failed`/`refused` events — never fake success or passed verification.
- Deploy-smoke verification triggers runtime deployment and polls terminal status; missing target/link or
  failure persists `refused` with dependency evidence, never `passed`; target service project access
  checked (`owner|maintainer|deployer`).
- Rollout is project-scoped, requires confirmation, `owner|maintainer` access; `record-only` moves
  provenance to `config-pending`, `apply-service` updates linked service config/env/mounts then triggers
  deployment (`applied` with deployment/appliedAt); refusals persisted; provenance holds ids/versions/
  transform ids/config SHA-256 digests/actor/service/installation only, no config values/secrets.
- Registry mutations require operator gate (`Settings.can('manage')` + operator); BFF forwards with
  `requireAuth` + `accessDelegated`.

## Shared-file integration snippets (NOT applied — primary-owned)

### 1. Schema ownership (`packages/schema/src/ownership/table-ownership.ts`)

Add to `TABLE_OWNERSHIP` (`template_verifications: 'project'` already present at line 216,
`saved_views: 'bff'` already present at line 532):

```ts
    deployment_retry_policies: 'runtime',
    template_registry_sources: 'project',
    template_registry_events: 'project',
    template_rollouts: 'project',
```

### 2. Schema service barrels

`packages/schema/src/service/runtime/index.ts` — extend existing deployment-queue export:

```ts
export {
    deploymentDeadLetterJobs,
    deploymentQueueJobs,
    deploymentRetryPolicies,
} from '../../global/runtime/deployment-queue'
```

`packages/schema/src/service/project/index.ts` — `templateVerifications` is already exported; add:

```ts
export {
    templateRegistryEvents,
    templateRegistrySources,
    templateRollouts,
} from '../../global/project/template-marketplace'
```

`packages/schema/src/global/project/index.ts` already wildcard-exports `template-marketplace`;
`packages/schema/src/global/runtime/index.ts` already wildcard-exports `deployment-queue`.

### 3. Dashboard routes, nav, settings, command menu

- Route registry: new `apps/dashboard/src/app/(app)/search/route.info.ts` + `page.tsx`. Regenerate via
  `cd apps/dashboard && bun --bun scripts/run-declarative-routing.ts build`. Generated shape if hand-maintained:
  import `* as SearchRoute from "@/app/(app)/search/route.info"` and export
  `Search = makeRoute("/search", { ...defaultInfo, ...SearchRoute.Route }, { page: SearchRoute.page, layout: SearchRoute.layout })`.
- Nav (`apps/dashboard/src/lib/nav/nav.ts`): optional WORK entry `{ href: Search(), labelKey: 'nav.search',
icon: SearchIcon, descriptionKey: 'nav.search.description' }` plus en/de catalog keys; extend
  `deep.integrations` keywords to `['github','gitlab','bitbucket','gitea','gitea or forgejo','webhook','notifications','push']`.
- Settings (`apps/dashboard/src/app/(app)/settings/settings-areas.ts`): Integrations description
  `'Git connections for GitHub, GitLab, Bitbucket and Gitea, notification channels, webhooks and the delivery log.'`
- Settings integrations landing (`apps/dashboard/src/app/(app)/settings/integrations/page.tsx`) already
  redirects to `SettingsIntegrationsGit()`. Optional `layout.tsx` tab change from `SettingsIntegrations()`
  (“Git providers”) to `{ href: SettingsIntegrationsGit(), label: 'Git connections' }` (add `SettingsIntegrationsGit` import).
- Command palette (`apps/dashboard/src/components/shell/command-menu-model.ts`) update no-match copy to
  `'No results — search covers projects, services, releases, databases, domains, incidents, schedules, previews, runbooks, and templates.'`
  and matching `command-menu-model.spec.ts`; optional palette link to `Search()`.

### 4. Literal allowlist regen (`apps/dashboard/src/i18n/messages/literal-allowlist.ts`, not edited)

Re-run the generator (`bun --bun apps/dashboard/scripts/regen-literal-allowlist.ts`; review diff) and
dashboard `bun --bun vitest run src/i18n/messages/coverage.spec.ts`. Not listing every literal here;
categories:

- **Removed/stale**: environments “Coming soon: copy placement…” copy; build-view “not stored by the service
  or runtime…” copy; approvals/releases sole-member “nobody approves own deployment / cannot tell that case
  apart” copy; queue page “nothing to save here / nothing to edit here” copy.
- **Changed**: approvals sole-member copy; queue page concurrency-limit copy; release detail sole-member copy.
- **New residual English**: queue retry-policy editor + queue page; release-policy settings panel (new file);
  build resource controls; approvals decision sheet/panel; environments-panel new copy; new
  `declarative-plan-panel.tsx`, `setting-origins-popover.tsx`; new templates panels/sheets, `/search`
  page, saved-view controls, and new error/refusal copy across changed dashboard files.

### 5. OpenAPI snapshot / SDK / API reference regeneration

Regenerate snapshot, SDK types/client, `protocol/openapi.json` and docs API manifest after integration:
`bun --bun scripts/generate-openapi.ts` (+ `--check`), `bun --cwd packages/sdk run sdk:generate`,
`bun --cwd packages/sdk run docs:api` (or `apps/doc/scripts/generate-reference.ts`). Changed surface:

- 10 new template registry/rollout paths: `GET/POST /templates/registry/sources`,
  `POST /templates/registry/sources/update|delete|sync`, `GET /templates/registry/events`,
  `POST /templates/registry/publish|verify`, `POST /templates/version-migrations/rollout`,
  `GET /templates/rollouts`; `TemplateDependencyUnavailable`/`TemplateSignatureInvalid`; verification
  status `refused`, modes `install-shape|deploy-smoke`.
- Search query params/kind enum; saved-view organization scope, new screens/filter keys, `organizationId`.
- Group `version`/`expectedVersion` and explain `envKind`; approval `canApprove`; queue retry-policy
  update procedure + `revision`/optional fields; service-build `timeoutMinutes`/`buildCpu`/`buildMemoryMiB`;
  `buildLimits`; project service create `provider`; git connection `legacyAppId`; integrations
  `bitbucketAccounts`/`bitbucketAccount`/`bitbucket` enum.

### 6. Unwired list screens + G08 auth-audit (documentation-only)

Screens not wired in G07 — add matching entries to `savedViewScreens`/`savedViewAllowedFilterKeys` and mount
`SavedViewControls` beside filters (apply validated values, reset offset where present):

- `releases/sets`: `releaseSets`, keys `['env','service']`.
- `releases/previews`: `releasePreviews`, keys `['q','project','sort']` (apply `parseSavedSort`-style sort).
- `releases/insights`: `releaseInsights`, keys `['range','groupBy']`.
- `releases/queue`: `releaseQueue`, keys `['reason','type']`.
- `templates`: `templates`, keys `['q','category','kind','provider','runtime','sort','verifiedOnly']`
  (exclude `page`).
- Runbooks catalogue: if URL filter state exists, add matching screen/keys (owner follow-up).

**G08 auth-audit registration (documentation-only)**: savedViewScreens += `'accessAudit'`; keys
`['action','actorId','targetId','group','resource','outcome','range','from','to']` matching `FILTERS` in
`apps/dashboard/src/app/(app)/access/audit/page.tsx`. Later replace its localStorage
`deployer.access.audit.saved-filters` `SavedFilter` UI with `SavedViewControls` (`screen="accessAudit"`,
no projectId). G07 must not implement identity audit query/export or touch access pages.

### 7. Follow-up note

Tree schema context (`apps/dashboard/src/domains/tree/schema/use-schema-context.ts`) still filters
`entry.kind === 'github' || 'gitlab'`; extend to Bitbucket/Gitea in follow-up. Legacy-CRUD→unified
connection backfill/mirror not added.

## Typed refusals, external dependencies, degraded paths

- **Git**: fleet returns `GitProviderNotConnected` / `GitProviderUnauthorized` / `GitProviderUnsupported` /
  `GitProviderApiFailure` with `publicMessage` naming provider; BFF passes through. Non-GitHub compose read
  is a typed dashboard refusal naming provider and tells user to paste compose file. Provider APIs remain
  external deps; no fake success. Legacy provider controllers write only legacy rows; new accounts flow
  through unified `/previews/connections` path (mirror on unified creation); legacy accounts without
  mirrored rows cannot use GitHub-only compose detect (`legacyAppId` null disables it).
- **Release**: typed `RuntimeNotFound`/`RuntimeConflict` for retry policy, `ProjectConflict` for stale
  release-policy/expectedVersion or stale plan hash, queue policy conflict/not-found. Approvals set
  `canApprove: false` for non-sole requester pending role/operator/allow-list rules; approve action refused.
  Limits: CPU/memory are persisted/read/recorded metadata only (no cgroup enforcement); timeout is enforced;
  concurrency `cancel` cancels queued same-service jobs, not running jobs; running jobs serialize via
  per-service permit unless `allow`; project concurrency edit stays in project settings.
- **Declarative**: group tree stale save `ProjectConflict`; cycle/missing parent/depth `ProjectInvalid`;
  declarative stale plan `ProjectConflict` detected client-side; parse failures stay local (no request).
  Group explain returns `unset`/null when no scoped/unscoped rows.
- **Search/saved views**: `SavedViewOrganizationForbiddenError` (`forbidden`) for non-member org create;
  `SavedViewNotFoundError` / `SavedViewProjectNotFoundError` for missing/unreadable/cross-tenant views/projects
  (no oracle). Search tenant visibility per kind; runbooks platform-operator-only fail-closed; templates
  global `is_system` catalogue (no tenant column, authenticated read).
- **Templates**: typed `TemplateDependencyUnavailable` with dependency names `registry`, `verification-key`,
  `signing-key`, `service-target`, `service-config-applier`, `deployment-runner`; `TemplateSignatureInvalid`;
  `TemplateMigrationConfirmationRequired`. Sync timeout/network/HTTP/missing URL → `registry` failure/refusal;
  unsigned sync only when source has no public key; keyed source missing signature refused. Every
  deploy-smoke refusal persisted `refused` with dependency/evidence, never `passed`; rollout apply failures
  persisted `refused` or `failed` (trigger failed/cancelled) as appropriate. No new package dependencies.

## Validation run

Workers ran targeted specs only. Manager/primary gates:

- `cd packages/schema && bun --bun vitest run src/global-migrations.spec.ts` — 4 passed.
- `cd packages/schema && bun --bun vitest run src/global/platform/saved-view-organization-migration.spec.ts` — 4 passed.
- Targeted specs (all passed): BFF git 4 files/47; fleet 1/10; dashboard git 6/86; project release-policy
  mirror/repo 6/4; runtime retry-policy 4; queue lifecycle 34–43; worker 34; deployment service 164;
  request resolution 65; builds/artifact 76 + 35; BFF releases 34/22, service-build 65 combined; dashboard
  build/approval 71/37, release-policy model 3; dashboard declarative/tree/service-settings 4 files/74;
  project group/tree/clone 5 files/156; contracts/project 3 files/29; BFF search/saved-views 4 files/70;
  dashboard search/saved-views 2 files/10; project template g07 11 + 9 + regression 26; BFF template 2 + 14;
  dashboard template 5 + 44.
- Not run per worker constraints: `tsc`/`bun check` workspace-wide, build, lint, root vitest, OpenAPI/SDK/docs
  regen, literal allowlist regen, package `dist` rebuild (note: `@deployer/schema` dist is stale, so project
  `bun check` reports `groups.version` until schema package rebuilds; BFF saved-views repo reports stale
  `SavedViewScope`/`organizationId` dist errors similarly; vitest resolves schema source).
- Primary validation commands: apply section 3 snippets; rebuild workspace packages (`packages/schema`,
  `packages/contracts/*`); run `cd packages/schema && bun --bun vitest run src/ownership/table-ownership.spec.ts`
  and service-barrel specs; regen OpenAPI/SDK/docs and literal allowlist; run dashboard coverage spec; run
  workspace typecheck/build/lint and targeted or full test gates.

## Files changed grouped by feature

**Git** — contracts: `packages/contracts/fleet/modules/git-providers/schema.ts`,
`packages/contracts/bff/modules/integrations/integrations.ts`,
`packages/contracts/bff/modules/projects/service-schemas.ts`; fleet:
`apps/api/tier/fleet/src/modules/git-providers/services/git-provider-connections/git-provider-connections.service.ts`
(+ `.spec.ts`); BFF: `apps/api/tier/bff/src/modules/integrations/services/git-providers.service.ts`
(+ `.spec.ts`), `.../integrations/mappers/mappers.ts` (+ `.spec.ts`),
`.../projects/projects.mappers.ts` (+ `.spec.ts`),
`apps/api/tier/bff/src/modules/previews/services/git-connections.service.spec.ts`; dashboard:
`domains/source/{model.ts,model.spec.ts,hooks.ts,components/source-editor.tsx,components/build-editor.tsx,components/change-source-sheet.tsx}`,
`domains/topology/components/create-service/{create-service-sheet.tsx,component-form.tsx,steps/launch-step.tsx}`,
`domains/topology/compose/{compose-source.ts,compose-review-server.ts}`, `domains/topology/core/state.ts`,
`domains/previews/git-connections/model.ts` (+ `.spec.ts`) + `connection-detail-sheet.tsx`,
`domains/previews/pr-previews/model.ts` (+ `.spec.ts`), `app/(app)/previews/page.tsx`,
`app/(app)/previews/[previewId]/page.tsx`,
`domains/integrations/{endpoints.ts,hooks.ts,invalidations.ts,capabilities.ts,components/integration-overview.tsx,components/git-sheets.tsx}`,
`domains/insights/components/setup-checklist.tsx`,
`app/(app)/settings/integrations/page.tsx`, `app/(app)/settings/integrations/apps/[id]/page.tsx`,
`app/(app)/settings/integrations/git/page.tsx`,
`app/(app)/settings/integrations/git/_components/repositories-sheet.tsx`.

**Release controls** — contracts/schema:
`packages/contracts/entities/src/entities/deployment/{retry.schema.ts,queue.schema.ts}`,
`.../entities/service/runner-config.schema.ts`, `packages/contracts/runtime/modules/deployment/{approval.ts,approval.spec.ts,retry-policy.ts,index.ts}`,
`packages/contracts/runtime/modules/builds.ts`, `packages/contracts/bff/modules/releases/releases.ts`,
`packages/contracts/bff/modules/builds/{service-build.ts,builds.ts}`,
`packages/schema/src/global/runtime/deployment-queue.ts`, migration 0299; runtime:
`apps/api/tier/runtime/src/modules/deployment/{services/deployment/deployment.service.ts,services/deployment-request-resolution/deployment-request-resolution.ts,repositories/deployment.repository.ts,controllers/deployment.controller.ts,ports/queue-deployments.port.ts,queue/deployment-queue-policy/deployment-queue-policy.ts,queue/deployment-queue-policy/deployment-retry-policy.repository.ts,queue/deployment-queue-policy/deployment-retry-policy.service.ts,queue/deployment-queue-lifecycle/deployment-queue-lifecycle.service.ts,queue/deployment-queue/deployment-queue.worker.service.ts,queue/repositories/deployment-queue.repository.ts,queue/repositories/in-memory-deployment-queue.repository.ts,builders/build-attempt-recorder.ts,builders/deployment-artifact-builder/deployment-artifact-builder.service.ts}`,
`apps/api/tier/runtime/src/modules/builds/{attempt-ledger/attempt-ledger.ts,builds.repository.ts}` (+ specs);
project: `apps/api/tier/project/src/modules/manifest/domain/release-policy-mirror.ts` (+ `.spec.ts`),
`.../manifest/repositories/release-policy.repository.spec.ts`; BFF:
`apps/api/tier/bff/src/modules/releases/{services/releases.service.ts,controllers/releases.controller.ts,release-mappers/release-mappers.ts}` (+ specs),
`apps/api/tier/bff/src/modules/service-build/{service-build.mappers.ts,services/service-build.service.ts}` (+ specs);
dashboard: `app/(app)/approvals/_components/{approval-decision-sheet.tsx,approval-model.ts}`,
`app/(app)/releases/[releaseId]/page.tsx`, `app/(app)/releases/queue/page.tsx`,
`app/(app)/builds/_components/builds/attempt-detail-sheet.tsx`,
`app/(app)/services/[serviceId]/settings/page.tsx`,
`.../settings/_components/release-policy-settings-{panel.tsx,model.ts,model.spec.ts}`,
`app/(app)/services/[serviceId]/build/_components/build-view.tsx`,
`domains/builds/model.ts` (+ `.spec.ts`), `domains/releases/{components/approvals-panel.tsx,endpoints.ts,hooks.ts,invalidations.ts}`,
`domains/service-config/hooks/build-hooks.ts` (+ `.spec.ts`), `test/components/approval-sheet.spec.tsx`.

**Declarative/env** — schema/migration/contracts: `packages/schema/src/global/project/group.ts`,
`packages/contracts/project/modules/group/{index.ts,index.spec.ts,settings.ts,settings.spec.ts}`, migration 0301;
project/BFF: `apps/api/tier/project/src/modules/group/{group-tree-validation/group-tree-validation.ts,repositories/group.repository.ts,controllers/group.controller.ts,services/group-settings/group-settings.service.ts}` (+ specs),
`apps/api/tier/project/src/modules/project/{repositories/project.repository.ts,repositories/project.repository.types.ts,services/project/project.service.ts}` (+ spec),
`apps/api/tier/project/src/modules/declarative/services/declarative-environment.service.ts`,
`apps/api/tier/bff/src/modules/groups/groups.controller.ts`; dashboard:
`domains/tree/core/{types.ts,store.ts,wire.ts,tree-version.ts,tree-version.spec.ts}`,
`domains/tree/environments/environments-defaults.ts` (+ `.spec.ts`),
`domains/tree/components/environments-panel.tsx`, `domains/declarative/{model.ts,model.spec.ts,invalidations.ts,components/declarative-plan-panel.tsx}`,
`app/(app)/settings/environments/_components/declarative-environments-view.tsx`,
`domains/service-settings/{model.ts,model.spec.ts,components/setting-origins-popover.tsx,components/settings-form.tsx}`,
`domains/group-settings/{hooks.ts,group-settings-panel.tsx}`.

**Search/saved views** — contracts/schema: `packages/contracts/bff/modules/{search.ts,saved-views.ts}`,
`packages/schema/src/global/platform/saved-view.ts` (+ new `saved-view-organization-migration.spec.ts`),
migration 0302; BFF: `apps/api/tier/bff/src/modules/search/{search.model.ts,repositories/search.repository.ts,services/search.service.ts,controllers/search.controller.ts}` (+ specs),
`apps/api/tier/bff/src/modules/saved-views/{saved-views.model.ts,repositories/saved-views.repository.ts,services/saved-views.service.ts,saved-views.errors.ts,controllers/saved-views.controller.ts}` (+ specs);
dashboard: `domains/search/{models.ts,hooks.ts}` (+ `models.spec.ts`),
`domains/saved-views/{components/saved-view-controls.tsx,models.spec.ts}`,
`app/(app)/search/{page.tsx,route.info.ts}`,
wired screens `app/(app)/{databases/page.tsx,storage/page.tsx,builds/page.tsx,previews/page.tsx,requests/page.tsx,inbox/page.tsx,schedules/_components/schedules-overview.tsx}`.

**Template trust/rollout** — schema/contracts: `packages/schema/src/global/project/template-marketplace.ts`,
migration 0298, `packages/contracts/project/modules/template/{marketplace.ts,registry.ts,rollout.ts,index.ts}`,
`packages/contracts/bff/modules/template/{index.ts,marketplace.ts}`; project/BFF:
`apps/api/tier/project/src/modules/template/{template.errors.ts,repositories/template.repository.ts,services/template/template.service.ts,services/template-registry/template-registry.service.ts,controllers/template.controller.ts}` (+ g07 specs),
`apps/api/tier/bff/src/modules/template/{services/template.service.ts,controllers/template.controller.ts}` (+ g07 spec);
dashboard: `domains/templates/{endpoints.ts,hooks.ts,invalidations.ts,model.ts,model.g07.spec.ts}`,
`app/(app)/templates/page.tsx`, `.../templates/_components/{template-authoring-panel.tsx,registry-sources-panel.tsx}`,
`app/(app)/templates/[templateId]/page.tsx`,
`.../templates/[templateId]/_components/{verification-panel.tsx,upgrade-dialog.tsx,template-management-panel.tsx,installation-rollout-status.tsx}`.

Docs: `docs/feature-wave/G07-integration.md` (this file).

## Known follow-ups / blockers for primary

1. Apply shared snippets: table ownership + runtime/project service barrels; regenerate dashboard route
   registry; nav/settings-areas/layout snippets; command-menu copy; unwired saved-view screens and G08
   auth-audit registration (documentation only — do not implement identity audit).
2. Regenerate OpenAPI snapshot, SDK types/client, protocol/openapi.json, API reference manifest, and
   dashboard literal allowlist; verify coverage spec.
3. Rebuild package declarations before final typecheck (stale `@deployer/schema` dist causes reported
   `groups.version` and saved-view org type errors; vitest uses source). Run schema ownership/service-barrel
   specs and final type/build gates.
4. Extend tree schema context to Bitbucket/Gitea if desired; consider legacy-account→unified backfill;
   optional palette link to `/search` and icons for new search kinds.
5. No functional blocker in owned G07 behavior. No migration applied to any database, no dev stack
   restart, no commit or push.
