# 20a — Settings inventory (current state, file-grounded)

**Status:** inventory of what exists today, for populating the registry in
[20](./20-service-settings-model.md). No target design is proposed except in §10.

**Scope.** Every value a person can configure for a service today, where it is stored,
what edits it, what reads it, and what breaks when it is moved into
`ServiceSettingsV1`. Cross-references only for the aggregates doc 20 excludes:
variables/secrets, domains, ports, bindings, compose sub-services.

**Method.** Read every declaration (`providerConfig`, `runnerConfig`, the group
schema, the dashboard model), every storage (Drizzle tables/columns, jsonb blobs),
and every consumer (a repo-wide search for each key across `apps/api`, `packages`), then matched
each stored key against `SERVICE_CONFIG_PARITY` (which is itself stale in places,
noted below). A key with no reader is marked **none**.

### Path abbreviations used in tables

| Tag | Path |
|---|---|
| `[PC]` | `packages/contracts/entities/src/entities/service/provider-config.schema.ts` |
| `[RC]` | `packages/contracts/entities/src/entities/service/runner-config.schema.ts` |
| `[RCF]` | `packages/contracts/entities/src/entities/service/runner-config-fields.ts` |
| `[SVC]` | `packages/contracts/entities/src/entities/service/service.schema.ts` |
| `[EXEC]` | `packages/contracts/entities/src/entities/service/executor-registry.ts` |
| `[PROC]` | `packages/contracts/entities/src/entities/service/process.schema.ts` |
| `[VOL]` | `packages/contracts/entities/src/entities/configuration/service-volume.schema.ts` |
| `[NET]` | `packages/contracts/entities/src/entities/project/network.schema.ts` |
| `[PVT]` | `packages/contracts/entities/src/entities/configuration/preview-template.schema.ts` |
| `[TPL]` | `packages/contracts/entities/src/entities/template/config.schema.ts` |
| `[PSET]` | `packages/contracts/entities/src/entities/project/settings.schema.ts` |
| `[MFS]` | `packages/contracts/project/modules/manifest/schemas.ts` |
| `[DB]` | `packages/nest/schema/src/global/project/deployment.ts` |
| `[ENVDB]` | `packages/nest/schema/src/global/project/environment.ts` |
| `[GRPDB]` | `packages/nest/schema/src/global/project/group.ts` |
| `[FLEETDB]` | `packages/nest/schema/src/global/fleet/deployment.ts` |
| `[RES]` | `apps/api/tier/runtime/src/modules/deployment/services/deployment-request-resolution.ts` |
| `[PAR]` | `apps/api/tier/runtime/src/modules/deployment/services/service-config-parity.ts` |
| `[DEF]` | `apps/api/tier/project/src/modules/service/services/service-config-defaults.ts` |
| `[VALID]` | `apps/api/tier/project/src/modules/service/services/service-config-validation.ts` |
| `[WRITE]` | `apps/api/tier/project/src/modules/service/services/service-config-write.ts` |
| `[REFUSE]` | `apps/api/tier/project/src/modules/service/services/service-config-refusals.ts` |
| `[EFF]` | `apps/api/tier/project/src/modules/service/services/service-effective-config.ts` |
| `[ACCESSOR]` | `apps/api/shared/src/core/modules/configuration/services/runtime-configuration-accessor.service.ts` |
| `[ENFORCE]` | `apps/api/shared/src/core/modules/configuration/project-settings-enforcement.ts` |
| `[TRIG]` | `apps/api/tier/runtime/src/modules/deployment/services/deployment-trigger.policy.ts` |
| `[RETPOL]` | `apps/api/tier/runtime/src/modules/deployment/services/deployment-retention.policy.ts` |
| `[NAMING]` | `apps/api/shared/src/core/modules/deployment/services/preview-naming.service.ts` |
| `[CLEAN]` | `apps/api/shared/src/core/modules/deployment/services/preview-cleanup-policy.service.ts` |
| `[PREVPOL]` | `apps/api/shared/src/core/modules/deployment/preview-policy.ts` |
| `[GW]` | `apps/api/tier/fleet/src/modules/providers/code/github/services/github-webhook-dispatch.service.ts` |
| `[GHCTL]` | `apps/api/tier/fleet/src/modules/providers/code/github/controllers/github.webhooks.controller.ts` |
| `[SCHEMA]` | `apps/api/tier/project/src/modules/group/settings-schema.data.ts` |
| `[GRPREPO]` | `apps/api/tier/project/src/modules/group/repositories/group.repository.ts` |
| `[CAT]` | `apps/dashboard/src/domains/tree/catalog.ts` |
| `[AVAIL]` | `apps/dashboard/src/domains/tree/schema/availability.ts` |
| `[TSET]` | `apps/dashboard/src/domains/tree/settings.ts` |
| `[POL]` | `apps/dashboard/src/domains/tree/policy.ts` |
| `[PREVS]` | `apps/dashboard/src/domains/tree/previews.ts` |
| `[VIEW]` | `apps/dashboard/src/domains/tree/schema/default-schema.ts` |
| `[MODEL]` | `apps/dashboard/src/domains/service-config/model.ts` |
| `[MOCK]` | `apps/dashboard/src/domains/service-config/mock.ts` |
| `[HOOKS]` | `apps/dashboard/src/domains/service-config/hooks.ts` |
| `[BFV]` | `apps/dashboard/src/app/(app)/services/[serviceId]/build/_components/build-view.tsx` |
| `[RTV]` | `apps/dashboard/src/app/(app)/services/[serviceId]/runtime/_components/runtime-view.tsx` |
| `[HLTH]` | `apps/dashboard/src/domains/alerts/hooks.ts` |

### Column legend

- **Scope**: `S` = per-service, `E` = per-environment overlay, `G` = per-group/project.
- **Supports**: stored runner ids are `manual | compose | orchestrator | kubernetes | nomad | static | worker-runtime | mock`; only `manual` and `compose`/`orchestrator` are **executable** today (`[EXEC]` 51–90; `static`, `kubernetes`, `nomad`, `worker-runtime`, `mock` are `unavailable`). Builders: `dockerfile | docker_compose | nixpacks | buildpack | railpack | external`. Dashboard stacks: `app-db`, `app-full`, `api-jobs`, `db-console`
  (`apps/dashboard/src/domains/topology/primitive-profile.ts#STACKS`, ~491). Primitive defaults: `PRIMITIVES` in `apps/dashboard/src/domains/topology/types.ts:76–92`.
- **Secret**: whether the value is or refers to a credential.
- **Risk** codes: `C` collision (two meanings), `D` stored twice, `F` fake/no storage, `A` ambiguous semantics, `S` stale parity, `—` none. Detail in §9.

---

## 0. Storage map (what a row can live in)

| Storage | Shape | Keys/columns | Written by |
|---|---|---|---|
| `services` | one row per service (`[DB]` 103–400) | `provider_id`, `provider_config`, `builder_id`, `builder_config`, `port`, `processes`, `port_mappings`, `environment_variables`, `secret_environment_variables`, `environment_variable_scopes`, `environment_variables_audit`, `resource_limits`, `replicas`, `restart_policy`, 12 × `health_check_*`, `deployment_retention`, `traefik_config`, `custom_domains`, `network`, `implements_contract`, `preview`, `is_active`, `metadata`, `deploy_hook_*`, hierarchy columns | `services.update` (`serviceUpdateInputSchema`, `packages/contracts/project/modules/service/crud/update.ts` 8–26) |
| `service_environments` | one row per (service, environment) (`[ENVDB]` 226–262) | `is_enabled`, `overrides.{disabled,replicas,strategy,providerRefOverride,runnerRefOverride,dependencyLinkPolicy}` | links/matrix writes; no dedicated settings procedure |
| `group_settings` | one row per (group, key, env_kind) (`[GRPDB]` 61–81) | `key`, `value` jsonb, `enforced`, `env_kind` | `groups.setSetting` / `groups.save` (`[GRPREPO]` 351–405, 522+) |
| `group_setting_allows` | one row per (group, key, env_kind) (`[GRPDB]` 88–106) | `allow` = `{kind:'values',values}` or `{kind:'range',min,max}` | same `groups.save` |
| `group_blueprints` | one row per group (`[GRPDB]` 131–142) | `stack`, `primitive`, `builder`, `runner_kind`, `tier`, `owner` | `groups.setBlueprint` |
| `group_environments` + `group_service_environments` | declaration + participation (`[GRPDB]` 109–154) | `name`, `kind`, `order`, `enforced`; `(service,environment)` | `groups.declareEnvironment`/`updateEnvironment` |
| `environments` | one row per project environment (`[ENVDB]` 123–223) | `rules` (typed `EnvironmentRules`), `trigger`, `require_approval` (in `metadata`), `domain_config`, `network_config`, `deployment_config`, `resource_limits`, `preview_settings`, `metadata` | project env config endpoints |
| `projects` | one row per project (`[DB]` 58–99) | `network`, `settings` (flat jsonb: `autoCleanupDays`, `maxPreviewEnvironments`, `defaultEnvironmentVariables`, `webhookSecret`, `deploymentStrategy`, `requireApprovalForProduction`, `defaultCpuLimit`, `defaultMemoryLimit`, `allowForkPrPreviews`, …, `[PSET]` 100–200), `metadata`, `base_domain` | project config endpoints |
| `deployment_templates` | one row per template (`packages/nest/schema/src/global/project/template.ts` 46–70) | `kind='preview'`, `config` (typed `previewTemplateConfigSchema`) | template endpoints |
| `preview_environments` | one row per preview (`[FLEETDB]` 18–51) | `subdomain`, `full_domain`, `ssl_*`, `expires_at`, `is_active`, `metadata`, env vars | preview provisioning |
| deploy document | `deployments.release_manifest` | the compiled `effectiveConfig` (a *projection*, not a setting) | `[RES]#buildReleaseManifest` 969–1020 |

The group storage is the only one with **enforcement** (`enforced`) and
per-environment-kind scoping (`env_kind`); service and environment storage are sparse
jsonb blobs with no enforcement and no environment-kind dimension.

---

## 1. Source

### 1.1 `providerConfig` variants (the full matrix)

`[PC]` defines the variants; `github`, `gitlab` and `bitbucket` are the **same object**
(lines 10–33); `artifact-bundle`/`container-registry` are the same object (35–56);
`manual` adds `dockerfilePath` (58–77).

| Key | github | gitlab | bitbucket | artifact-bundle | container-registry | manual |
|---|---|---|---|---|---|---|
| `providerAppId` | ✅ | ✅ | ✅ | — | — | — |
| `sourceUrl` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `branch` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `rootPath` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `buildContext` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `dockerfilePath` | ✅ | ✅ | ✅ | — | — | ✅ |
| `image` | ✅ | ✅ | ✅ | ✅ **required** | ✅ **required** | ✅ |
| `autoSyncEnabled` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `webhookEnabled` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `authSecretRef` | ✅ **required** | ✅ | ✅ | ✅ | ✅ | ✅ |
| `watchPaths` | ✅ optional | ✅ | ✅ | ✅ | ✅ | ✅ |
| `previewBranches` | ✅ optional | ✅ | ✅ | ✅ | ✅ | ✅ |

Executor truth (`[EXEC]` 92–114): `github`, `gitlab`, `container-registry`, `artifact-bundle`, `manual` are executable; `bitbucket` is **unavailable** (alias none). `manual` and `artifact-bundle` are aliases of other kinds, not separate executors.

### 1.2 Source rows

| Proposed key | Stored at | Current control | Type / allowed | Default | Consumer (file#symbol) | Scope | Secret | Supports | Hidden/disabled when | Risk |
|---|---|---|---|---|---|---|---|---|---|---|
| `source.providerId` | `services.provider_id` (`[DB]` 123) | create wizard; not on Build tab | enum 6 values (`packages/contracts/common/src/provider-runner.schema.ts:3–10`) | no default; required | `[RES]#resolveSource` 202–240; `[RES]#resolveBuilderAndRunner` 341; `[EXEC]` | S | no | all ids stored, 5 execute | never | C: UI calls it provider, plan calls it source provider |
| `source.providerAppId` | `providerConfig.providerAppId` (`[PC]` 12) | create wizard only | string | absent | repo listing / clone-as-app: `apps/api/tier/fleet/src/modules/providers/code/github/repositories/github-apps.repository.ts#findProviderApps` 65–82; BFF `git-providers.service.ts` 78,128,169 | S | no | github/gitlab/bitbucket | non-git provider | A: consumed by integrations, not the deploy plan (parity says `project`) |
| `source.repositoryUrl` | `providerConfig.sourceUrl` (`[PC]` 13) | Build tab root dir only; source URL from create wizard | string | `''` (`[DEF]#defaultProviderConfig` 61) | `[RES]#resolveSource` 207,275–285 | S | no | git providers + manual | image-only (`source.kind=image`) | — |
| `source.branch` | `providerConfig.branch` (`[PC]` 14) | create wizard; not editable on Build tab | string | `'main'` (`[DEF]` 62) | `[RES]#resolveSource` 208,283; `[TRIG]` 195–206 (tracked branch gate) | S | no | git providers | image-only; previews ignore it | A: also the deploy ref; webhook may override (`[RES]` 253–274) |
| `source.rootPath` | `providerConfig.rootPath` (`[PC]` 15) | Build tab "Root directory" (`[BFV]` 258–273) | string | `'.'` (`[DEF]` 63) | **none for build location**: only `[RES]#resolveEffectiveConfig` 552 records it into `effectiveConfig.rootPath`. Builder clones the repo root (`deployment-artifact-builder.service.ts` 218–245) | S | no | all | never | F: recorded, never applied; browser validates `..` (`[MODEL]#badPath` 269) but server does not |
| `source.buildContext` | `providerConfig.buildContext` (`[PC]` 16) | none (create default only) | string | `'.'` (`[DEF]` 64) | **none**: `[RES]#resolveEffectiveConfig` 549 records it only; `builder-detection.ts` 25 says only the root is read | S | no | all | never | F: same as `rootPath` |
| `source.dockerfilePath` | `providerConfig.dockerfilePath` (`[PC]` 17,64) | Build tab "Dockerfile path" / "Compose file" (`[BFV]` 275–288) | string | `'Dockerfile'` (`[DEF]` 65) | `[RES]#resolveBuilderAndRunner` 351,378; `[RES]#resolveEffectiveConfig` 546; bucket guard `deployment-artifact-builder.service.ts` 309 | S | no | dockerfile builder, compose builder (as compose file) | image-only | **C**: one key means Dockerfile or compose file; **D**: dashboard also treats it as compose file (`[MODEL]` 32,392–396) |
| `source.image` | `providerConfig.image` (`[PC]` 18,41,65) | create wizard | string | `''` (`[DEF]` 66) | `[RES]#resolveSource` 209,247–252 (any non-empty image ⇒ `sourceType: custom`); `[RES]#resolveBuilderAndRunner` 352–357 | S | no | all | repo-built services | A: an image on a git provider silently short-circuits the build |
| `source.autoSyncEnabled` | `providerConfig.autoSyncEnabled` (`[PC]` 19) | Build tab "Deploy on every push" (`[BFV]` 461) | boolean | `true` (`[DEF]` 67) | `[TRIG]` 186–193 (`auto_sync_disabled`), event origin only, stable envs only | S | no | git providers | non-git | A: duplicates `environment.rules.autoDeployEnabled` |
| `source.webhookEnabled` | `providerConfig.webhookEnabled` (`[PC]` 20) | none (create default) | boolean | `true` (`[DEF]` 68) | `[TRIG]` 177–184 (`webhook_disabled`), event origin only, stable envs only | S | no | git providers | non-git | A: create path stores `false` for wizards then triggers never fire |
| `source.authSecretRef` | `providerConfig.authSecretRef` (`[PC]` 21) | none | string | `'default'` (`[DEF]` 69) | `[VALID]#authSecretRefIssues` 63–77 accepts only `default`/`none`; no resolver. Cloning uses the platform credential (`deployment-artifact-builder.service.ts` 228–245) | S | ref | all | never | F: parity marks `pending` PROJ-023; a stored value beyond `default`/`none` is refused on write |
| `source.watchPaths` | `providerConfig.watchPaths` (`[PC]` 22) | Build tab "Watch paths" (`[BFV]` 468–482) | string[] ≤50 globs (`packages/contracts/entities/src/entities/service/watch-paths.ts:18–70`) | absent = every push | `[TRIG]` 213–226; `[RES]#resolveEffectiveConfig` 557 | S | no | git providers | non-git | — |
| `source.previewBranches` | `providerConfig.previewBranches` (`[PC]` 28) | none (raw PATCH) | string[] globs | absent | `[GHCTL]#handleBranchPreview` 204–258 (only GitHub push path) | S | no | github | non-github; no PR preview | A: preview policy is otherwise project/group-level; no schema validation of the globs |

---

## 2. Build

`builderId` is **the runner id** (`[SVC]` 50), not a builder kind. The plan maps it to
`(builder, runner)` through `[EXEC]` (`[RES]#resolveBuilderAndRunner` 341–386), and
`dockerfilePath` is read from `providerConfig`, not from any `build.*` object.

| Proposed key | Stored at | Current control | Type / allowed | Default | Consumer | Scope | Secret | Supports | Hidden/disabled when | Risk |
|---|---|---|---|---|---|---|---|---|---|---|
| `build.builder` | `services.builder_id` (`[DB]` 133) | Build tab "Builder" is the *dashboard* builder (`[BFV]` 249–257, `[MODEL]#BUILDERS` 11–20), which is **not persisted**; the column is the runner | enum `serviceRunnerTypeSchema` (`provider-runner.schema.ts:51–60`) | required | `[RES]#resolveBuilderAndRunner` 349–385; `[EXEC]`; `[VALID]#builderExecutorIssues` 118–123 | S | no | all 8 ids stored, 2 execute | never | **C/A**: two vocabularies (`dockerfile\\|nixpacks\\|railpack\\|buildpacks\\|compose\\|static` vs `manual\\|compose\\|orchestrator\\|…`); `[MODEL]#normalizeBuilder` 338–346 guesses by substring |
| `build.dockerfilePath` | `providerConfig.dockerfilePath` | Build tab (`[BFV]` 275) | string | `'Dockerfile'` | builder `dockerfile` via `[RES]` 546–548 + artifact builder 309 | S | no | manual, kubernetes/nomad/worker (unavailable) | builder ≠ dockerfile | C with `source.dockerfilePath` and `build.composeFile` |
| `build.composeFile` | `builderConfig.composeFile` (`[RC]` 27,223) | Build/Runner form via `[RCF]` ("Compose file") | string | `'docker-compose.yml'` (`[RCF]` 252,291) | **none**: `[PAR]` 261–264 says `pending` PROJ-040, "the compose runner auto-detects the file" | S | no | compose, orchestrator | builder ≠ compose | F: the value the UI edits is never read; the *legacy* `providerConfig.dockerfilePath` is |
| `build.composeContent` | `builderConfig.composeContent` (`[RC]` 29) | none | string | absent | **none** (`[PAR]` 265–268 `pending`) | S | no | compose | never | F |
| `build.composeProjectName` | `builderConfig.appName` (compose, `[RC]` 25) / `composeProjectName` (orchestrator, `[RC]` 224) | `[RCF]` "Compose project name" | string | absent | **none** (`[PAR]` 257–260, 269–272 `pending`: the runner derives it) | S | no | compose, orchestrator | never | **C/D**: two key names for one concept |
| `build.profiles` | `builderConfig.profiles` (`[RC]` 31,225) | `[RCF]` "Compose profiles" | string[] | `[]` | **none** (`[PAR]` 273–276 `pending`); `dockerComposeRuntimeRunnerOptions` accepts `profiles` but nothing writes it | S | no | compose, orchestrator | never | F |
| `build.composeEnvironment` | `builderConfig.environment` (`[RC]` 33,227) | none | `Record<string,string>` | `{}` | **none** (`[PAR]` 277–280: the service env chain is what is injected) | S | possibly (values) | compose, orchestrator | never | F + secret risk: a plaintext env map |
| `build.declaredServices` | `builderConfig.declaredServices` (`[RC]` 35–43) | none (read model) | array `{name,image,ports}` | `[]` | **none** (`[PAR]` 281–284) | S | no | compose | never | F |
| `build.subServices` | `builderConfig.subServices` (`[RC]` 226, `orchestratorSubServiceSchema` 139–207) | none (read model; children are real rows) | array of sub-service specs | `[]` | **none** for deploy (`[PAR]` 285–288); the dashboard renders it (`services/[serviceId]/components/page.tsx`) | S | no | orchestrator | never | F: a second, unsynced copy of real service rows |
| `build.autoDeploySubtree` | `builderConfig.autoDeploySubtree` (`[RC]` 234–236) | `[RCF]` select | `whole-stack\\|changed-only` | `whole-stack` | **none** (`[PAR]` 289–292) | S | no | orchestrator | never | F |
| `build.previewScope` | `builderConfig.previewScope` (`[RC]` 242–244) | `[RCF]` select | `whole-stack\\|changed-only` | `whole-stack` | **none** (`[PAR]` 293–296) | S | no | orchestrator | never | F |
| `build.args` (container args) | `builderConfig.args` (`[RC]` 81) | `[RCF]` "Command arguments" | string[] | `[]` | recorded in `effectiveConfig.args` (`[RES]` 580); **no runner reads them** — swarm uses `startupCommand` as `['sh','-lc',…]` (`swarm-runtime-runner.service.ts` 723–724) | S | no | manual/kubernetes/nomad/worker fields | never | F: plan declares it, nothing executes |
| `build.buildArgs` | `builderConfig.buildArgs` (`[RC]` 108) | Build tab build-args rows (`[BFV]` 381–440), saved (`[HOOKS]#useSaveBuildConfig` 145–176) | `Record<string,string>` | absent | `[RES]#resolveBuildInputs` 702–710 → builder | S | no (secrets go to `buildSecrets`) | dockerfile/compose builders | never | D: dashboard models `BuildArg[]` with `secret` flag (`[MODEL]` 22–27) but the flag is dropped on save; validation differs (`[MODEL]#validateBuild` 294–304 vs server `z.record`) |
| `build.buildSecrets` | `builderConfig.buildSecrets` (`[RC]` 113) | none | string[] env names | absent | `[RES]#resolveBuildInputs` 712–721 (refuses a missing value) | S | names only | dockerfile composers | never | — |
| `build.strategy` | `builderConfig.strategy` (`[RC]` 80) | `[RCF]` select | `rolling\\|recreate\\|blue-green\\|canary` | `rolling` (`[RCF]` 54) | **none** (`[PAR]` 173–176 `pending` DEPLOY-065) | S | no | all | never | **D/A**: four strategy vocabularies (`[DB]`/env rules/project/`[PSET]`) |
| `build.installCommand` | dashboard-only `BuildConfig.installCommand` (`[MODEL]` 34) | Build tab (`[BFV]` 291–305) | string | `''`/`npm ci` by builder (`[MOCK]#seedConfig` 37) | **browser only** (`[MODEL]#buildPlan` 400–433); never sent by `[HOOKS]#useSaveBuildConfig` | S | no | dashboard seed | builder ∉ {nixpacks,railpack,static} | F |
| `build.buildCommand` | dashboard `BuildConfig.buildCommand` (`[MODEL]` 35) | Build tab (`[BFV]` 308–322) | string | `''`/`npm run build` (`[MOCK]` 38) | **browser only** (`[MODEL]#buildPlan`); not persisted | S | no | dashboard seed | builder ∉ {nixpacks,railpack,buildpacks,static} | F |
| `build.outputDirectory` | dashboard `BuildConfig.outputDirectory` (`[MODEL]` 36) | Build tab (`[BFV]` 325–339) | string | `''`/`dist` (`[MOCK]` 39) | **browser only**; static runner has `outputDir` (`[RC]` 278) but the runner is unavailable | S | no | dashboard/static | builder ≠ static | F (and D with `builderConfig.outputDir`) |
| `build.cache` | dashboard `BuildConfig.cache` (`[MODEL]` 38) | Build tab toggle (`[BFV]` 485) | boolean | `true` (`[MOCK]` 44) | **browser only** (`[MODEL]#buildPlan` 382) | S | no | dashboard seed | never | F |
| `build.timeoutMinutes` | dashboard `BuildConfig.timeoutMinutes` (`[MODEL]` 42) | Build tab (`[BFV]` 516–528) | int 1–120 | `20` (`[MOCK]` 47) | **browser only**; no deploy timeout per build | S | no | dashboard seed | never | F |
| `build.cpu` | dashboard `BuildConfig.buildCpu` (`[MODEL]` 43) | Build tab (`[BFV]` 529–540) | number 0.25–16 | `2` (`[MOCK]` 48) | **browser only**; build resources never reach the builder | S | no | dashboard seed | never | F |
| `build.memoryMiB` | dashboard `BuildConfig.buildMemoryMiB` (`[MODEL]` 44) | Build tab | number ≥256 | `4096` (`[MOCK]` 49) | **browser only** | S | no | dashboard seed | never | F |
| `build.autoDeploy` | dashboard `BuildConfig.autoDeploy` (`[MODEL]` 41) | Build tab "Deploy on every push" (`[BFV]` 461) | boolean | `true` (`[MOCK]` 46) | saved as `providerConfig.autoSyncEnabled` (`[HOOKS]` 161–166) | S | no | dashboard seed | never | **D** (same value, two names) |
| `build.rootDirectory` | dashboard `BuildConfig.rootDirectory` (`[MODEL]` 31) | Build tab "Root directory" (`[BFV]` 258) | string | `''` | saved as `providerConfig.rootPath` (`[HOOKS]` 161–166) | S | no | dashboard seed | never | **D** with `source.rootPath`; meaning differs (`''` vs `'.'`) |
| `build.watchPaths` | dashboard `BuildConfig.watchPaths` (`[MODEL]` 40) | Build tab (`[BFV]` 468–482) | string[] | `['src/**','package.json']` (`[MOCK]` 45) | saved as `providerConfig.watchPaths` | S | no | dashboard seed | never | D |
| `build.outputDir` (static) | `builderConfig.outputDir` (`[RC]` 278) | `[RCF]` static fields | string | `'dist'` (`[RCF]` 386) | **none**: static runner unavailable (`[EXEC]` 70–73), parity `refused` (`[PAR]` 248–250) | S | no | static (unavailable) | never | F |
| `build.indexFile` (static) | `builderConfig.indexFile` (`[RC]` 279) | `[RCF]` | string | `'index.html'` (`[RCF]` 393) | none (`[PAR]` 251–253 `refused`) | S | no | static (unavailable) | never | F |
| `build.errorPage` (static) | `builderConfig.errorPage` (`[RC]` 280) | `[RCF]` | string | absent | none (`[PAR]` 254–256 `refused`) | S | no | static (unavailable) | never | F |
| `build.namespace` | `builderConfig.namespace` (`[RC]` 119) | `[RCF]` | string | absent | none (`[PAR]` 221–223 `refused`) | S | no | kubernetes (unavailable) | never | F |
| `build.deploymentName` | `builderConfig.deploymentName` (`[RC]` 120) | `[RCF]` | string | absent | none (`[PAR]` 224–226) | S | no | kubernetes (unavailable) | never | F |
| `build.serviceAccountName` | `builderConfig.serviceAccountName` (`[RC]` 122) | `[RCF]` | string | absent | none (`[PAR]` 227–229) | S | no | kubernetes (unavailable) | never | F |
| `build.queueName` | `builderConfig.queueName` (`[RC]` 251) | `[RCF]` | string | absent | none (`[PAR]` 230–232) | S | no | worker-runtime (unavailable) | never | F |
| `build.concurrency` | `builderConfig.concurrency` (`[RC]` 252) | `[RCF]` | int | absent | none (`[PAR]` 233–235) | S | no | worker-runtime (unavailable) | never | F |
| `build.maxRetries` (worker) | `builderConfig.maxRetries` (`[RC]` 253) | `[RCF]` | int | absent | none (`[PAR]` 236–238) — collides with `runtime.restart.maxAttempts` | S | no | worker-runtime (unavailable) | never | **C** |
| `build.jobName` | `builderConfig.jobName` (`[RC]` 260) | `[RCF]` | string | absent | none (`[PAR]` 239–241) | S | no | nomad (unavailable) | never | F |
| `build.datacenter` | `builderConfig.datacenter` (`[RC]` 261) | `[RCF]` | string | absent | none (`[PAR]` 242–244) | S | no | nomad (unavailable) | never | F |
| `build.nomadNamespace` | `builderConfig.nomadNamespace` (`[RC]` 262) | `[RCF]` | string | absent | none (`[PAR]` 245–247) | S | no | nomad (unavailable) | never | F |
| `build.mock` fields | `builderConfig.{implements,engine,source,behavior,previewOnly}` (`mock-config.schema.ts`) | none | mixed | — | none (`[PAR]` 297–311 `refused`) | S | no | mock (unavailable) | never | F |

---

## 3. Runtime

| Proposed key | Stored at | Current control | Type / allowed | Default | Consumer | Scope | Secret | Supports | Hidden/disabled when | Risk |
|---|---|---|---|---|---|---|---|---|---|---|
| `runtime.replicas` | `services.replicas` (`[DB]` 196) | Runtime tab stepper (`[RTV]` 246–278), saved (`[HOOKS]` 269) | int 0–100 | `1` (DB default) | `[RES]#resolveDeploymentRequest` 636–641 → `runtimeRunnerOptions.replicas` 461; clamped by `[ACCESSOR]#toReplicas` 322–337; swarm converges | S+E (env bounds) | no | manual/docker (ignored >1), swarm | autoscale enabled (dashboard) | A: env bounds come from `projects.settings.environments.<env>.replicas`, not `environments.rules.replicas` (`[ACCESSOR]` 290–307) |
| `runtime.resources.cpu` | `resourceLimits.cpu` (`[DB]` 185) | Runtime tab "CPU limit" (`[RTV]` 291–303) | string, cores (`"0.5"`) | none | `[RES]#parseCpuCount` 190–194 → `cpuShares` 620–622; fallback `metadata.resources.cpus` 622 | S+E | no | docker/swarm | never | A: string type, two parsers (`[RES]` 171–194) |
| `runtime.resources.memory` | `resourceLimits.memory` (`[DB]` 184) | Runtime tab "Memory limit" (`[RTV]` 313–326) | string, `"512m"\\|"1g"` | none | `[RES]#parseMemoryBytes` 171–187 → `memoryLimitBytes` 623–625 | S+E | no | docker/swarm | never | A: unit string |
| `runtime.resources.reservations.cpu` | `resourceLimits.reservations.cpu` (`[DB]` 189) | Runtime tab "CPU reservation" (`[RTV]` 304–312) | string | absent ⇒ limit is reservation | `[RES]` 628–630 → `cpuReservationShares` | S+E | no | docker/swarm | never | A |
| `runtime.resources.reservations.memory` | `resourceLimits.reservations.memory` (`[DB]` 189) | Runtime tab "Memory reservation" (`[RTV]` 327–336) | string | absent | `[RES]` 631–633 → `memoryReservationBytes` | S+E | no | docker/swarm | never | A |
| `runtime.resources.storage` | `resourceLimits.storage` (`[DB]` 186) | none | string | absent | **none**; writes refused (`[REFUSE]` 30–36); parity refuses (`[PAR]` 90–92) | S | no | none | always (no runner enforces a quota) | F |
| `runtime.restart.condition` | `restartPolicy.condition` (`[DB]` 202–206) | Runtime tab select (`[RTV]` 358–366) | `none\\|on-failure\\|any` (UI `never\\|on-failure\\|always`) | `null` ⇒ runner default (`any`) | `[RES]` 472 → docker `docker-runtime-runner.service.ts` 441–451; swarm 769–773 | S+E | no | docker, swarm | never | A: two vocabularies |
| `runtime.restart.maxAttempts` | `restartPolicy.maxAttempts` | Runtime tab "Maximum retries" (`[RTV]` 368–376) | int ≥0 | absent | docker `MaximumRetryCount` 447; swarm `maxAttempts` 771–773 | S+E | no | docker (on-failure), swarm | condition ≠ on-failure | — |
| `runtime.restart.delaySeconds` | `restartPolicy.delaySeconds` | none | number ≥0 | absent | swarm only (`swarm-runtime-runner.service.ts` 774–777); docker ignores | S+E | no | swarm | runner ≠ swarm | A: no UI, runner-specific |
| `runtime.port` | `services.port` (`[DB]` 141) | Runtime tab "Port" sheet (`[RTV]` 635–668) | int | null | `[RES]#resolveEffectiveConfig` 538 (`port ?? ports[0]`) → `effectiveConfig.port`; route target | S | no | all | never | **D**: primary port vs `builderConfig.ports[0]` fallback |
| `runtime.ports` | `builderConfig.ports` (`[RC]` 82) | `[RCF]` "Container ports" | int[] | `[]` | `[RES]` 537–538, 561 → `effectiveConfig.ports` (first is fallback port) | S | no | manual/kubernetes/nomad/worker | never | D with `runtime.port` and `runtime.portMappings` |
| `runtime.processes[]` | `services.processes` (`[DB]` 146) | none in dashboard | `ServiceProcess[]` (`[PROC]` 18–41) | `null` = single implicit process | `[RES]#parseProcesses` 160–163, 485, 662 → `runtimeRunnerOptions.processes` | S | no | all runners receive them; only swarm/docker multi-process consumers vary | never | A: per-process replicas/resources duplicate service-level ones |
| `runtime.processes[].replicas` | inside `processes[]` | none | int >0 | `1` (`[PROC]` 30) | same | S | no | see above | `processes` null | D |
| `runtime.processes[].resourceLimits` | inside `processes[]` | none | `{memory?,cpu?}` | absent | same; `[PROC]` 31–37 | S | no | see above | `processes` null | D |
| `runtime.processes[].command` | inside `processes[]` | none | string | absent | same | S | no | see above | `processes` null | A vs `runtime.startCommand` |
| `runtime.portMappings[]` | `services.portMappings` (`[DB]` 151) | ports page (aggregate) | `ServicePortMapping[]` (`[PROC]` 50–58) | `null` | `[RES]#parsePortMappings` 165–168, 487, 663 → `runtimeRunnerOptions.portMappings` | S | no | swarm/docker/compose publish | never | D with `service_ports` and `builderConfig.ports` |
| `runtime.startCommand` | `builderConfig.startCommand` (`[RC]` 80,134) | Runtime tab (`[RTV]` 342–356), saved (`[HOOKS]` 297–300) | string | `''` | `[RES]` 459 → `startupCommand`; docker 375, compose runner 26, railpack 23–24, swarm 723–724 (`sh -lc`) | S | no | manual/docker/swarm/compose; not orchestrator | never | A: shell string vs argv (`runtime.args` ignored) |
| `runtime.gracefulShutdownSeconds` | `builderConfig.gracefulShutdownSeconds` (`[RC]` 93) | Runtime tab ("Graceful shutdown") (`[RTV]` 378–390), saved | int ≥0 | `30` (`[RCF]` 122) | `[RES]` 479–481 → `stopGraceSeconds`; swarm 787 `?? 30` | S | no | swarm | runner ≠ swarm | **S**: parity still says `pending` (`[PAR]` 195–198) but it is consumed |
| `runtime.networkMode` | `builderConfig.networkMode` (`[RC]` 92) | `[RCF]` select | `bridge\\|host\\|overlay` | `bridge` (`[RCF]` 115) | `[RES]` 451–454 → `networkMode`; docker `HostConfig.NetworkMode`; compose ditto | S | no | manual/docker/swarm; compose realizer | never | A: overlay only means something on swarm |
| `runtime.autoscale.enabled` | **browser only** (`[MODEL]` 50–57) | Runtime tab toggle (`[RTV]` 199) | boolean | `false` (`[MOCK]` 54) | **none**: `[HOOKS]#useSaveRuntimeConfig` never sends it; `effectiveConfig` has no autoscale | S | no | dashboard | never | F |
| `runtime.autoscale.min/max/targetCpu/scaleDownDelayMin` | browser only | Runtime tab (`[RTV]` 208–243) | numbers | `2/6/70/5` (`[MOCK]` 54) | **none** (only `[MODEL]#simulateScaling` 468–501) | S | no | dashboard | `enabled=false` | F |
| `runtime.update.strategy` | browser only `RuntimeConfig.update` (`[MODEL]` 86–91) | Runtime tab (`[RTV]` 402–414) | `rolling\\|recreate` | `rolling` (`[MOCK]` 63) | **none**: swarm `UpdateConfig` hardcodes `parallelism:1, order:'start-first', failureAction:'rollback'` (`swarm-runtime-runner.service.ts` 743–748) | S | no | dashboard | never | F |
| `runtime.update.maxSurge` | browser only | Runtime tab (`[RTV]` 417–422) | int | `1` (`[MOCK]` 63) | **none** | S | no | dashboard | strategy ≠ rolling | F |
| `runtime.update.maxUnavailable` | browser only | Runtime tab | int | `0` (`[MOCK]` 63) | **none** | S | no | dashboard | strategy ≠ rolling | F |
| `runtime.update.rollbackOnFailedHealth` | browser only | Runtime tab | boolean | `true` (`[MOCK]` 63) | **none**; real rollback is state-machine driven | S | no | dashboard | never | F |
| `runtime.volumes[]` (dashboard) | **browser only** `VolumeConfig[]` (`[MODEL]` 66–72) | Runtime tab volumes panel (`[RTV]` 897–1030) | `{mountPath,sizeGiB,node}` | seeded per primitive (`[MOCK]` 65–67) | **none**: not sent on save | S | no | dashboard | never | F |
| `runtime.volumes[]` (typed) | `builderConfig.volumes` (`[RC]` 90, `[VOL]`) | none | `ServiceVolume[]` (`type`, `name`, `source`, `readOnly`, `shareWithPreviews`) | absent | svc-project teardown preview (`service.service.ts:1845` `resolveSavedServiceVolumes`); **runtime plan still reads legacy `volumeMounts`** (`[RES]` 581) | S | maybe (`source` path) | typed: none yet in plan | never | **D**: typed and legacy forms, plus browser `VolumeConfig`; parity `pending` (`[PAR]` 184–187) |
| `runtime.volumeMounts[]` | `builderConfig.volumeMounts` (`[RC]` 83) | `[RCF]` "Volume mounts" | string[] `[source:]target[:ro]` | `[]` | `[RES]` 581 → `effectiveConfig.volumes`; swarm/docker mounts | S | no | manual/docker/swarm | never | D |
| `runtime.secretRefs[]` | `builderConfig.secretRefs` (`[RC]` 91) | `[RCF]` "Secret references" | string[] | `[]` | `[RES]` 582 → `effectiveConfig.secretRefs`; swarm secret mounts | S | names only | swarm | runner ≠ swarm | A: names resolve nothing today (no secret store lookup in plan) |
| `runtime.environmentStrategies` | **nowhere** — DTO only (`[SVC]` 47) | none | `partial<Record<envName, strategy>>` (`provider-runner.schema.ts:83–93`) | absent | **none**; parity `pending` DEPLOY-065 (`[PAR]` 145–148) | S | no | none | never | **F**: accepted by the update DTO, no column, no reader |

---

## 4. Health

All health columns are on `services` (`[DB]` 211–229), inherited down sub-services by
`[EFF]#mergeServiceConfig` 119–177 (with a "equal to creation default means unset"
heuristic, 64–69) and emitted to the plan by `[RES]#resolveEffectiveConfig` 564–578.

| Proposed key | Stored at | Current control | Type / allowed | Default | Consumer | Scope | Secret | Supports | Hidden/disabled when | Risk |
|---|---|---|---|---|---|---|---|---|---|---|
| `health.path` | `services.health_check_path` (`[DB]` 211) | Health tab (`[HLTH]` 243–246) | string/null | `'/health'` (DB default) | `[RES]` 565 → `effectiveConfig.healthCheck.path`; `service-healthcheck.ts#healthCheckPathOf` 105–122 | S+E | no | all | `health.kind=command` | A: `null` from the UI for a non-http check, yet DB default is `/health` |
| `health.method` | `health_check_method` (`[DB]` 217) | none | `GET\\|HEAD\\|POST` | `'GET'` | `[RES]` 570 → `effectiveConfig`; `service-healthcheck.ts` builds the probe | S+E | no | all | kind ≠ http | F: stored default only, no UI writes it |
| `health.scheme` | `health_check_scheme` (`[DB]` 218) | none | `http\\|https` | `'http'` | `[RES]` 571; `service-healthcheck.ts` 85 | S+E | no | all | kind ≠ http | F |
| `health.host` | `health_check_host` (`[DB]` 219) | none | string | `'127.0.0.1'` | `[RES]` 572; probe URL | S+E | no | all | kind ≠ http | F |
| `health.port` | `health_check_port` (`[DB]` 221) | Health tab (`[HLTH]` 247–250) | int/null | `null` ⇒ service `port` | `[RES]` 573; `endpointPort` `service-healthcheck.ts` 97 | S+E | no | all | kind ≠ http | D: three ports (`runtime.port`, `builderConfig.ports`, health port) |
| `health.intervalSeconds` | `health_check_interval` (`[DB]` 212) | Health tab (`[HLTH]` 255) | int | `30` | `[RES]` 566; `intervalMs` `service-healthcheck.ts` 93 | S+E | no | all | never (no enable toggle today) | A: UI also lets timeout > interval; validation is browser-only (`[MODEL]#validateRuntime` has no health rule; `apps/dashboard/src/domains/source/runner.ts#runnerProblems`) |
| `health.timeoutSeconds` | `health_check_timeout` (`[DB]` 213) | Health tab (`[HLTH]` 256) | int | `10` | `[RES]` 567; `timeoutMs` 94 | S+E | no | all | never (no enable toggle today) | A: no `timeout < interval` check server-side |
| `health.retries` | `health_check_retries` (`[DB]` 214) | Health tab (`[HLTH]` 257) | int | `3` | `[RES]` 568 **and** 482–484 (`healthCheckMaxRetries`, execution retries) | S+E | no | all | never (no enable toggle today) | **A/D**: one value drives two different retry concepts |
| `health.startPeriodSeconds` | `health_check_start_period` (`[DB]` 223) | Health tab "grace period" (`[HLTH]` 258) | int | `0` | `[RES]` 574; `startPeriodMs` 96 | S+E | no | all | never (no enable toggle today) | — |
| `health.expectedStatus` | `health_check_expected_status` (`[DB]` 225) | Health tab (`[HLTH]` 259–262; only a single 3-digit code is persisted) | int/null | `null` = any 2xx | `[RES]` 575; probe `curlTest` | S+E | no | all | kind ≠ http | A: UI accepts a range (`200-299`, `[HLTH]` 299) then silently drops it |
| `health.expectedText` | `health_check_expected_text` (`[DB]` 227) | none | string/null | `null` | `[RES]` 576; `service-healthcheck.ts` 80–89 (falls back to `wget --spider`) | S+E | no | all | kind ≠ http | F: no UI |
| `health.command` | `health_check_command` (`[DB]` 229) | Health tab when type=command (`[HLTH]` 251–254) | string/null | `null` | `[RES]` 577; probe as `CMD-SHELL` | S+E | no | all | kind ≠ command | A: command supersedes the http probe but `path` may stay set |
| `health.type` (dashboard) | browser only (`HealthConfig.type`, `apps/dashboard/src/domains/alerts/mock-data.ts:293–306`) | Health tab segmented control | `http\\|command` | `http` | **browser only**; mapped to which columns are written | S | no | dashboard | never | F |
| `health.headers` (dashboard) | browser only (`HealthConfig.headers`) | Health tab text area | `Name: value` lines | empty | **none** | S | possibly | dashboard | never | F |
| `deploy.envRules.healthGate` | `environments.rules.healthGate` (`[ENVDB]` 134, `[PSET]` 33) | environment form | `strict\\|lenient\\|off` (`projectEnvironmentHealthGateSchema`) | `'strict'` | state machine `healthGateConfig` (`deployment-execution-workflow.service.ts` 1450, `resolveHealthGateConfig`) | E | no | all | never | A: separate from the service probe; no inventory of what each mode does |
| `deploy.envRules.trafficPolicy.*` | `environments.rules.trafficPolicy` (`[ENVDB]` 134) | environment form | `{maxErrorRatePercent,maxLatencyMs,allowCrossRegionFailover}` | 5 / 1000 / false | **validation only** (`environment-config-validation.ts:38–41`); no deploy or rollback consumer | E | no | none | never | F |

---

## 5. Networking

Runtime-level network fields are split between `builderConfig` and the `services.network`
jsonb. Domain mappings and ports/bindings are separate aggregates (cross-ref at the end).

| Proposed key | Stored at | Current control | Type / allowed | Default | Consumer | Scope | Secret | Supports | Hidden/disabled when | Risk |
|---|---|---|---|---|---|---|---|---|---|---|
| `network.networkMode` | `builderConfig.networkMode` (`[RC]` 92) | `[RCF]` select | `bridge\\|host\\|overlay` | `bridge` | `[RES]` 451–454 → runner host config | S | no | docker/swarm/compose | never | A: duplicated by group `network.*` meaning a *security boundary*, not a docker mode |
| `network.service.dnsProviderId` | `services.network.dnsProviderId` (`[DB]` 259, `[NET]` 78) | Network/DNS panel (`service-network.service.ts` 190, 244) | string/null | `null` ⇒ inherit project | `service-network.service.ts` 185–250, 604; DNS record provisioning | S | no | all | provider not configured | D: inherited from `projects.network` with no marker of which fields were overridden (`[EFF]` 200–203 replaces the whole object) |
| `network.service.zoneId` | `services.network.zoneId` (`[NET]` 80) | same | string/null | `null` | same | S | no | all | never | D |
| `network.service.zoneName` | `services.network.zoneName` (`[NET]` 82) | read model | string/null | `null` | same | S | no | all | never | A: derived from the provider zone |
| `network.service.recordType` | `services.network.recordType` (`[NET]` 84) | same | `A\\|AAAA\\|CNAME\\|TXT` | `CNAME` | DNS provisioning | S | no | all | never | — |
| `network.service.recordContent` | `services.network.recordContent` (`[NET]` 86) | same | string/null | `null` | DNS provisioning | S | no | all | never | — |
| `network.service.proxied` | `services.network.proxied` (`[NET]` 88) | same | boolean | `true` | DNS provisioning (provider-specific) | S | no | provider with proxy | provider without proxy | A |
| `network.service.autoProvision` | `services.network.autoProvision` (`[NET]` 90) | same | boolean | `false` | DNS provisioning at bind time | S | no | all | never | — |
| `network.service.visibility` | `services.network.visibility` (`[NET]` 95) | same | `private\\|public` | `public` | ingress route visibility (`platform-routes-source.service.ts` comment 13) | S | no | all | never | — |
| `network.service.tls.enabled` | `services.network.tls` (`[NET]` 27–34) | same | boolean | `false` | edge TLS for the service's hostnames | S | no | all | no hostname | A |
| `network.service.tls.httpRedirect` | `services.network.tls` | same | boolean | `true` | edge redirect | S | no | all | `tls.enabled=false` | A |
| `network.service.dnsRecords` | `services.network.dnsRecords` (`[NET]` 103–112) | none (provider books) | array | `[]` | DNS cleanup on delete | S | no | all | never | A: provider-side identity stored in the service row |
| `network.customDomains` | `services.custom_domains` (`[DB]` 256) | domains page (aggregate) | string[] | null | `[ACCESSOR]` 208,264 → `effective.routing.domains`; container-link redaction; **not** an ingress route source (`platform-routes-source.service.ts` 21–22 says hostnames must come from a verified mapping) | S | no | all | never | **C/A**: parity says `deploy-other` routes, ingress ignores it; `service_domain_mappings` is authoritative |
| `network.traefikConfig` | `services.traefik_config` (`[DB]` 255) | none | opaque `traefikConfigBuilder` blob | null | **none**: parity `refused` (`[PAR]` 140–142); `[REFUSE]` 9 says no reader/editor | S | no | none | always | F |
| `network.boundary` | `group_settings.key='network.boundary'` (`[SCHEMA]` 144–149) | group Settings screen (Network page) | boolean | absent | **dashboard only**: `[AVAIL]`, `[POL]`; no server reader (see §9) | G | no | groups | never | F-server / browser policy only |
| `network.stance` | `network.stance` (`[SCHEMA]` 150–159) | group Settings | `allow-inside\\|deny-all` | absent | dashboard only | G | no | groups | `boundary=false` | F-server |
| `network.mutualTls` | `network.mutualTls` (`[SCHEMA]` 160–166) | group Settings | boolean | absent | dashboard only | G | no | groups | `boundary=false` | F-server |
| `network.range` | `network.range` (`[SCHEMA]` 167–173) | group Settings | CIDR (`[AVAIL]` 188–194) | absent | dashboard only | G | no | groups | `boundary=false` | F-server |
| `network.dnsSuffix` | `network.dnsSuffix` (`[SCHEMA]` 174–180) | group Settings | hostname | absent | dashboard only | G | no | groups | `boundary=false` | F-server |
| `network.egress` | `network.egress` (`[SCHEMA]` 181–186) | group Settings | `platform\\|static\\|none` | absent | dashboard only | G | no | groups | `boundary=false` | F-server |
| `network.routing.middlewares` | `routing.middlewares` (`[SCHEMA]` 188–203) | group Settings | string[] from 6 fixed options | absent | dashboard only (`[AVAIL]`, `[POL]`); ingress middleware kinds are elsewhere (`[PAR]`-adjacent, doc 22) | G | no | groups | never | **C**: a group list and the Traefik middleware registry are unrelated |
| `network.providers.allow.*` | `providers.allow.{dns,registry,git,secrets,notification}` (`[SCHEMA]` 79–98) | group Settings | string[] | absent | dashboard only: `[AVAIL]#allowedProviderIds` 156–177, `[POL]#allowedSet` 254; `uses-model.ts:171` | G | no | groups | never | A: "allow list" values are choices, not stored values |

Cross-references excluded from the registry (doc 20 §20.6.2): `service_ports` (`[GRPDB]` 163–181), `service_bindings` (`[GRPDB]` 184–197), `network_policies` (`[GRPDB]` 200–212), `service_domain_mappings` (`packages/contracts/project/modules/domain/**`), `service_environments` variables (`[ENVDB]` 265–316), and the service variables/secrets columns (`[DB]` 155–182, service variables view).

---

## 6. Deploy

| Proposed key | Stored at | Current control | Type / allowed | Default | Consumer | Scope | Secret | Supports | Hidden/disabled when | Risk |
|---|---|---|---|---|---|---|---|---|---|---|
| `release.retention.maxSuccessfulDeployments` | `services.deployment_retention->>'maxSuccessfulDeployments'` (`[DB]` 234–248) | none | int | `5` (DB default + `[RETPOL]` 56) | `[RETPOL]#retentionLimit` 52–59; `deployment-retention.service.ts` 78–126 | S | no | all | `autoCleanup=false` | — |
| `release.retention.maxImages` | same jsonb | none | int | `5` (`image-garbage-collection.policy.ts` 60) | `image-garbage-collection.policy.ts` 55–60; `image-garbage-collection.service.ts` 154 | S | no | local-image runners | never | A: two independent retention counters |
| `release.retention.keepArtifacts` | same jsonb | none | boolean | `true` (DB default) | `deployment-retention.service.ts` 112–125 | S | no | all | never | — |
| `release.retention.autoCleanup` | same jsonb | none | boolean | `true` | `[RETPOL]` 55 (`false` ⇒ keep everything); `image-garbage-collection.policy.ts` 55 | S | no | all | never | — |
| `release.retention.cleanupSchedule` | same jsonb | none | cron string | absent | **none** (`[PAR]` deploys retention but nothing schedules by it; the sweep is time-driven) | S | no | none | never | F |
| `release.preDeployCommand` | `builderConfig.preDeployCommand` (`[RC]` 99) | `[RCF]` text | string ≤4096, no control chars (`[RC]` 54–69) | absent | `[RES]#resolveLifecycleCommands` 502–525 → `lifecycleCommands`; executor `deployment-execution-workflow.service.ts` 1446 | S | no | all executable | never | — |
| `release.postDeployCommand` | `builderConfig.postDeployCommand` (`[RC]` 101) | `[RCF]` text | same | absent | same | S | no | all executable | never | — |
| `release.lifecycleCommandTimeoutSeconds` | `builderConfig.lifecycleCommandTimeoutSeconds` (`[RC]` 103) | `[RCF]` number | int >0 | `600` implied (`[RC]` 102, default is documented not schema-defaulted) | `[RES]` 510–523 | S | no | all executable | neither command set | A: "defaults to 600s" but the schema default is absent; the executor decides |
| `release.strategy` | `builderConfig.strategy` (`[RC]` 80) | `[RCF]` select | 4 values | `rolling` | **none** (`[PAR]` 173–176); swarm update config is hardcoded | S | no | none | never | **D**: see `deploy.strategy.environment` |
| `deploy.strategy.environment` | `environments.rules.deploymentStrategy` (`[ENVDB]` 134) | environment form | `rolling\\|recreate\\|blue-green\\|canary` | `'rolling'` | state machine only (`deployment.service.ts` 5943–5948 → `buildStateMachineScopeConfig`) | E | no | all | never | D with project `settings.deploymentStrategy` and service `environmentStrategies` |
| `deploy.autoDeploy` | `environments.rules.autoDeployEnabled` (`[ENVDB]` 134) | environment form | boolean | `true` | `[TRIG]` 160–170, event origin only | E | no | all | never | A/D: also `providerConfig.autoSyncEnabled`, project `autoDeployEnabled` (`[ENFORCE]` 49–53 says the project one is never checked) |
| `deploy.envRules.startupMode` | `environments.rules.startupMode` (`[ENVDB]` 134) | environment form | `parallel\\|sequential` (`projectEnvironmentStartupModeSchema`) | `'parallel'` | **none** | E | no | none | never | F |
| `deploy.envRules.replicas` | `environments.rules.replicas` (`[ENVDB]` 134) | environment form | `{min,max}` ≥0 | `{1,1}` | **none**: `[ACCESSOR]#toReplicaBounds` 290–307 reads `projects.settings.environments.<env>.replicas` instead | E | no | none | never | **D/A**: the rules value is displayed but not enforced |
| `deploy.envRules.profiles` | `environments.rules.profiles` (`[ENVDB]` 134) | environment form | string[] | `[]` | **none** | E | no | none | never | F |
| `deploy.environment.deploymentConfig.*` | `environments.deployment_config` (`[ENVDB]` 163–171) | legacy env config form | `{autoDeployEnabled,deploymentStrategy,healthCheckEnabled,rollbackEnabled,maxInstances,deployTimeoutMinutes}` | null | **none** except `autoDeployEnabled` as a fallback in `[TRIG]` 163 | E | no | none | never | F: 5 of 6 keys dead |
| `deploy.environment.resourceLimits` | `environments.resource_limits` (`[ENVDB]` 172–177) | legacy form | `{memory,cpu,storage,maxServices}` | null | **none** (no consumer found) | E | no | none | never | F |
| `deploy.environment.requireApproval` | `environments.metadata.requireApproval` (`[ENVDB]` 196–197) | env approval panel (BFF read/write `projects-write.service.ts` 152–154) | boolean | false | **none in the deploy path**: the real gate is the project key `requireApprovalForProduction` (`deployment-approval.policy.ts` 22–27, `deployment.service.ts` 1676–1684) | E | no | none | never | **F/A**: displayed as a gate, never checked; "no column by design" |
| `deploy.link.enabled` | `service_environments.is_enabled` (`[ENVDB]` 236) | environment/service matrix | boolean | `true` | `[TRIG]` 149–154 (`environment_link_disabled`) | E | no | all | never | — |
| `deploy.link.disabled` | `service_environments.overrides.disabled` (`[ENVDB]` 238) | same | boolean | absent | `[TRIG]` 143–148 | E | no | all | never | A: two ways to disable (`is_enabled` + `overrides.disabled`) |
| `deploy.link.replicas` | `overrides.replicas` (`[ENVDB]` 239) | same | `{min,max}` | absent | `[TRIG]#overridePatch` 110–120 **merges into `effectiveConfig` only** (`deployment.service.ts` 1446–1453); never reaches `runtimeRunnerOptions.replicas` | E | no | none effectively | never | **A**: looks like a replica override, is a recorded blob |
| `deploy.link.strategy` | `overrides.strategy` (`[ENVDB]` 240) | same | string | absent | same `overridePatch` → `effectiveConfig.deploymentStrategy`; runner strategy is hardcoded | E | no | none effectively | never | A |
| `deploy.link.providerRefOverride` | `overrides.providerRefOverride` (`[ENVDB]` 242) | none | string | absent | **none** (`[TRIG]` 107–108 says no resolver exists) | E | no | none | never | F |
| `deploy.link.runnerRefOverride` | `overrides.runnerRefOverride` (`[ENVDB]` 242) | none | string | absent | **none** | E | no | none | never | F |
| `deploy.link.dependencyLinkPolicy` | `overrides.dependencyLinkPolicy` (`[ENVDB]` 243) | none | unknown | absent | **none** | E | no | none | never | F |
| `deploy.enabled` | `services.is_active` (`[DB]` 336) | service menu (pause deployments) | boolean | `true` | `[TRIG]` via deployment gate; deploy-hook gate (`[PAR]` 127) | S | no | all | never | — |
| `deploy.hook.tokenHash` | `services.deploy_hook_token_hash` (`[DB]` 373) | History tab deploy-hook panel, but the panel is **mock** (`[HOOKS]` 370–403, `[MOCK]` 263–308) | SHA-256 hex, write-once | null | `deploy-hook-trigger.source.ts`, `deploy-hook-token.ts` | S | yes (hash) | all | never | **A**: real server feature, fake UI (the mock token is not the stored hook) |
| `deploy.hook.tokenPrefix` | `services.deploy_hook_token_prefix` (`[DB]` 375) | same mock panel | string | null | deploy-hook UI/service | S | no | all | never | same |
| `deploy.hook.rotatedAt` | `services.deploy_hook_rotated_at` (`[DB]` 376) | same | timestamp | null | deploy-hook service | S | no | all | never | same |
| `deploy.group.releases.rollout` | `releases.rollout` (`[SCHEMA]` 212–220) | group Settings (Releases page) | 4 strategies | absent | **dashboard only** (`[AVAIL]`, `[POL]`); no server reader | G | no | groups | never | F-server / D |
| `deploy.group.releases.approvals` | `releases.approvals` (`[SCHEMA]` 221–225) | group Settings | boolean | absent | dashboard only; the real approval gate is per environment | G | no | groups | never | F-server / D |
| `deploy.group.source.trigger` | `source.trigger` (`[SCHEMA]` 109–117) | group Settings | `push\\|tag\\|new-image\\|upstream\\|manual` | absent | dashboard only | G | no | groups | never | F-server |
| `deploy.group.source.builder` | `source.builder` (`[SCHEMA]` 118–127) | group Settings | `auto\\|dockerfile\\|nixpacks\\|railpack\\|buildpacks\\|static` | absent | dashboard only | G | no | groups | never | F-server / **C** vocabulary |
| `deploy.group.runner.engine` | `runner.engine` (`[SCHEMA]` 129–131) | group Settings | `auto\\|docker\\|swarm` | absent | dashboard only | G | no | groups | never | F-server |
| `deploy.group.runner.restart` | `runner.restart` (`[SCHEMA]` 132–134) | group Settings | `on-failure\\|always\\|never` | absent | dashboard only | G | no | groups | never | F-server |
| `deploy.group.runner.nonRoot` | `runner.nonRoot` (`[SCHEMA]` 135–138) | group Settings | boolean | absent | dashboard only | G | no | groups | never | F-server |
| `deploy.group.runner.readOnlyRoot` | `runner.readOnlyRoot` (`[SCHEMA]` 139–142) | group Settings | boolean | absent | dashboard only | G | no | groups | never | F-server |
| `deploy.group.placement.regions` | `placement.regions` (`[SCHEMA]` 208–210) | group Settings | string[] | absent | dashboard only (`[AVAIL]` option source) | G | no | groups | never | F-server |
| `deploy.serviceType` | `services.type` (`[DB]` 117) | create wizard | `application\|compose\|sub-services\|database\|static\|worker\|kubernetes\|nomad` | required | UI composition hint only; parity says `project` (`[PAR]` 69–71), no runner reads it | S | no | all | never | A: looks like a behaviour switch, is a label; overlaps `builderId` and `primitive` |
| `deploy.blueprint.*` | `group_blueprints.{stack,primitive,builder,runnerKind,tier,owner}` (`[GRPDB]` 131–142) | add-service launcher | strings | null | stored/read into dashboard tree state (`apps/dashboard/src/domains/tree/store.ts` 114–121); **no server-side service-creation consumer** found | G | no | groups | never | F: "what a new service starts with" is never read on create |
| `deploy.group.environments.*` | `group_environments.{name,kind,order,enforced}` (`[GRPDB]` 109–128) | group Settings (Environments) | name/kind/order/bool | — | inherited env declarations; `group_service_environments` (`[GRPDB]` 145–154) | G | no | groups | never | A: separate from `environments` table; two environment models |

---

## 7. Preview

There are **five** preview vocabularies today: branch globs, per-service backend
resolution, template config, manifest preview, group/UI settings, plus the project
policy. Only some are consumed.

| Proposed key | Stored at | Current control | Type / allowed | Default | Consumer | Scope | Secret | Supports | Hidden/disabled when | Risk |
|---|---|---|---|---|---|---|---|---|---|---|
| `preview.branches` | `providerConfig.previewBranches` (`[PC]` 28) | none | string[] globs | absent | `[GHCTL]` 204–258; `cascade preview-response-*` push path only | S | no | github | non-github | A: no PR path, and the glob has no write-time validation |
| `preview.backend.mode` | `services.preview.backendResolution.mode` (`[DB]` 289–311, `[PVT]` 52–102) | none in dashboard | `shared\\|staging\\|isolated\\|ephemeral\\|external\\|linked-preview\\|fixed\\|mock\\|derive` | `linked-preview` (`[PVT]` 180–183) | `apps/api/tier/project/src/modules/service/services/preview-topology.resolver.ts` 134–160, 291 (dry-run endpoint `services.previewTopologyResolve`, `manifest-diff.ts` 289); **not the deploy path** (`[ENFORCE]` 220–225) | S | no | all | never | A: 9 modes, 3 of which are legacy aliases (`[PVT]` 43–50) |
| `preview.backend.targetService` | `backendResolution.targetServiceId` | none | string | absent | preview-topology resolver | S | no | mode=shared | mode ≠ shared | — |
| `preview.backend.targetEnvironment` | `backendResolution.targetEnvironment` | none | string | consumer env | preview-topology resolver | S | no | mode=shared/fixed | mode ∉ {shared,fixed} | A: free-form environment name |
| `preview.backend.database` | `backendResolution.database` (`[PVT]` 10–27) | none | `{mode: staging\\|empty\\|seeded{kind,schema\\|backupId}}` | absent | preview-topology resolver → preview run plan (`preview-run.plan.ts#assertPreviewRunSafe` 73–125) | S | no | mode ∈ {staging,isolated,ephemeral} | mode ∈ {shared,external,mock,fixed} | — |
| `preview.backend.url` | `backendResolution.url` (`[PVT]` 78) | none | URL | — | preview run plan (external) | S | no | mode=external | mode ≠ external | — |
| `preview.backend.credentialRef` | `backendResolution.credentialRef` (`[PVT]` 80) | none | secret ref | absent | preview run plan (`envVar` injection) | S | ref | mode=external | mode ≠ external | A: a ref with no store to resolve it |
| `preview.backend.mockRef` | `backendResolution.mockRef` (`[PVT]` 90) | none | service id/name | — | preview-topology resolver 497 | S | no | mode=mock | mode ≠ mock | — |
| `preview.backend.derive` | `backendResolution.{fromInputKey,fallbackEnvironment}` (`[PVT]` 94–98) | none | strings | — | preview-topology resolver | S | no | mode=derive | mode ≠ derive | — |
| `preview.linkedServices[]` | `services.preview.linkedServices` (`[DB]` 312–329, `[PVT]` 109–175) | none | array `{serviceId,mode,mockRef,fixedEnvironment,envVar,database,externalUrl,credentialRef}` | `[]` | preview-topology resolver 147–175 | S | ref (`credentialRef`) | all | never | A/D: duplicates `service_dependencies.target_config` (`[DB]` 418–433) |
| `preview.subdomainTemplate` | `services.preview.subdomainTemplate` (`[DB]` 330, `[PVT]` 186) | none | string | `'{branch}-{service}'` | **none** (only a spec fixture uses it) | S | no | none | never | F |
| `preview.group.enabled` | `previews.enabled` (`[SCHEMA]` 227–230) | group Settings — **not on any page** (`[SCHEMA]` 41–44 says previews keys are on no page) | boolean | absent; UI default `false` (`[PREVS]` 44–53) | dashboard `[AVAIL]`/`[PREVS]` only | G | no | groups | never | F-server / unreachable UI |
| `preview.group.baseline` | `previews.baseline` (`[SCHEMA]` 231–236) | `[AVAIL]#baselineChoices` 118 | `auto` or environment name | `auto` (`[PREVS]` 45) | `[PREVS]#resolveBaseline` 106–128 (dashboard preview builder) | G | no | groups | `previews.enabled=false` | — (browser) |
| `preview.group.ttl` | `previews.ttl` (`[SCHEMA]` 237–247) | group **Previews** tab (`previews-panel.tsx` 26–60, 295–421) | `6h\\|24h\\|3d\\|7d\\|merged` | `24h` (`[PREVS]` 47) | dashboard only (`[PREVS]#resolvePreviewDefaults` 82–92, `previewProblems`); **no server reader** | G | no | none | `previews.enabled=false` | F-server |
| `preview.group.urlPattern` | `previews.urlPattern` (`[SCHEMA]` 248–253) | group Previews tab (`previews-panel.tsx` 26–60) | string with `{number}/{service}/{branch}/{domain}` | `'pr-{number}.{service}.{domain}'` (`[PREVS]` 48) | dashboard only; **no server reader** (deploy naming uses `[NAMING]`) | G | no | none | `previews.enabled=false` | **C**: single-brace tokens vs `PreviewNamingService`'s `{{branch}}` double-brace (`[NAMING]` 50–70) |
| `preview.group.maxConcurrent` | `previews.maxConcurrent` (`[SCHEMA]` 254–258) | group Previews tab (`previews-panel.tsx` 26–60) | int 1–100 | `10` (`[PREVS]` 49) | dashboard only; the enforced cap is `maxPreviewEnvironments` | G | no | none | `previews.enabled=false` | **D**: two caps |
| `preview.group.protection` | `previews.protection` (`[SCHEMA]` 259–267) | group Previews tab (`previews-panel.tsx` 26–60) | `none\\|sign-in\\|token` | `none` | dashboard only; **no server reader** | G | no | none | `previews.enabled=false` | F-server |
| `preview.group.approval` | `previews.approval` (`[SCHEMA]` 268–273) | group Previews tab (`previews-panel.tsx` 26–60) | boolean | `false` | dashboard only; **no server reader** | G | no | none | `previews.enabled=false` | F-server |
| `preview.group.dependencies` | `previews.dependencies` (`[SCHEMA]` 274–289) | group Previews tab (`previews-panel.tsx` 26–60) | `read-only\\|namespaced\\|read-write` | `read-only` | dashboard only; **no server reader** | G | no | none | `previews.enabled=false` | F-server |
| `preview.group.secrets` | `previews.secrets` (`[SCHEMA]` 290–305) | group Previews tab (`previews-panel.tsx` 26–60) | `preview-scoped\\|inherit-baseline\\|none` | `preview-scoped` | dashboard only; the real fork rule hard-replaces env (`preview-environment.policy.ts` 53–66) | G | no | none | `previews.enabled=false` | F-server |
| `preview.template.urlPattern` | `deployment_templates.config.urlPattern` where `kind='preview'` (`packages/nest/schema/src/global/project/template.ts` 46–70; `[TPL]` 71–86) | template editor | string | required | `[NAMING]#buildPreviewName` 123–134 via `[GW]` 237–245 | S (template ref) | no | all | no template | **A/C**: a second url-pattern syntax (`{{…}}`) |
| `preview.template.namingStrategy` | `previewTemplateConfigSchema.namingStrategy` (`[TPL]` 73) | template editor | `pr\\|branch\\|branch_hash\\|custom` | — | `[NAMING]#resolveName` 72–116 | S | no | all | no template | **A**: GitHub dispatch never passes `namingStrategy` (`[GHCTL]` 360–373), so it always infers `pr\\|branch` (`[GW]` 216–217) |
| `preview.template.ttlHours` | `previewTemplateConfigSchema.ttlHours` (`[TPL]` 74–79) | template editor | int 1–2160 | `168` | **none** at cleanup (`[GW]` 546–550 passes the project's hours) | S | no | none | never | **D**: three TTL units (hours/days/`6h\\|24h…`) |
| `preview.template.autoDeleteOnMerge/OnClose` | `[TPL]` 80–81 | template editor | boolean | `true` | `[CLEAN]#shouldCleanup` 46–76 but the caller hardcodes `true,true` (`[GW]` 546–550) | S | no | none effectively | never | F |
| `preview.template.envOverlayStrategy` | `[TPL]` 82–84 | template editor | `inherit\\|merge\\|replace` | `merge` | **none**: the real overlay is chosen by `preview-environment.policy.ts` 53–66 (fork ⇒ replace) | S | no | none | never | F |
| `preview.manifest.strategy` | `manifest.preview.strategy` (`[MFS]` 80–101) | manifest editor | `per-pr\\|per-branch\\|disabled` | `per-pr` | `manifest-diff.ts#buildPreviewView` 252–256 (dry-run view only) | G | no | manifest | never | A: a second policy, only read when `disabled` |
| `preview.manifest.dependencyMode` | `manifest.preview.dependencyMode` | manifest editor | `reuse\\|create` | `create` | **none** (per-dependency `mode` is what the resolver reads) | G | no | none | never | F |
| `preview.manifest.ttlHours` | `manifest.preview.ttlHours` (`[MFS]` 85–89) | manifest editor | int 1–720 | `72` | **none** | G | no | none | never | F |
| `preview.manifest.quota` | `manifest.preview.quota` (`[MFS]` 90–98) | manifest editor | `{maxEnvironments,cpus,memory,storage}` | absent | **none** | G | no | none | never | F |
| `preview.policy.autoCleanupDays` | `projects.settings.autoCleanupDays` (`[PSET]` 102–105, `[PSET]` 90–98 bounds) | project preview settings | int 1–365 | `30` | `[PREVPOL]#resolvePreviewPolicy` 34–52 → `[GW]` 541–550; `[RETPOL]#logRetentionCutoff` 37–48 | G | no | all | never | **D/A**: one number is preview TTL *and* log retention |
| `preview.policy.maxPreviewEnvironments` | `projects.settings.maxPreviewEnvironments` (`[PSET]` 106–109) | project preview settings | int 1–50 | `10` | `preview-provisioning.service.ts#canProvisionPreview` 480, 333–337 | G | no | all | never | D with group `previews.maxConcurrent` |
| `preview.policy.allowForkPrPreviews` | `projects.settings.allowForkPrPreviews` (`[PSET]` 120) | project security settings | boolean | `false` | `preview-environment.policy.ts#resolvePreviewEnvironmentPolicy` 22–29; `assertPreviewForkAllowed` 35–45 | G | no | all | never | — |
| `preview.environment.trigger.*` | `environments.trigger` (`[ENVDB]` 136, `environment.schema.ts` 40–76) | environment wizard | `{source,sourceBranch,sourcePR,schedule,webhookSecretRef,ttlHours,destroyOnMerge}` | null | `environment-trigger.resolution.ts`; preview env creation | E | ref (`webhookSecretRef`) | all | never | A: `ttlHours` here vs project days |
| `preview.environment.settings.*` | `environments.preview_settings` (`[ENVDB]` 179–187) | none | `{autoCleanupEnabled,cleanupAfterDays,sourceType,sourceBranch,sourcePR,sourceCommit,expiresAt}` | null | **none** (only config-history round-trips it, `config-snapshots.ts` 63,122) | E | no | none | never | F + D |
| `preview.contract` | `services.implements_contract` (`[DB]` 282–285, `[SVC]` 157) | none | `{contractRef,compatibility?}` (`mock-config.schema.ts`) | null | `preview-topology.resolver.ts` 40, 497 (contract compatibility for mocks; dry-run only) | S | no | all | never | A: identity for DI mocks, not a deploy input (parity `project`) |
| `preview.row.*` | `preview_environments` (`[FLEETDB]` 18–51) | preview list | aggregate row (`subdomain`, `fullDomain`, `ssl`, `expiresAt`, `isActive`, `webhookTriggered`, env, metadata) | — | ingress (preview routes), TTL cleanup | E | env is encrypted | all | — | Cross-ref aggregate (not a setting) |

---

## 8. Observability

Observability settings are almost entirely group/project-level; the service contributes
health (already listed) and retention.

| Proposed key | Stored at | Current control | Type / allowed | Default | Consumer | Scope | Secret | Supports | Hidden/disabled when | Risk |
|---|---|---|---|---|---|---|---|---|---|---|
| `observe.group.backups` | `operations.backups` (`[SCHEMA]` 314–316) | group Settings (Operations page) | `off\\|weekly\\|daily\\|hourly` | absent | **none** (no server or dashboard consumer found) | G | no | none | never | F |
| `observe.group.alertChannel` | `operations.alertChannel` (`[SCHEMA]` 317–319) | group Settings (Operations page) | notification provider | absent | dashboard readiness (`readiness.ts` 210–211); no server consumer | G | no | groups | never | F-server |
| `observe.group.owner` | `ownership.owner` (`[SCHEMA]` 321–323) | group Settings | owner | absent | dashboard readiness/overview (`overview.ts` 81,253) | G | no | groups | never | F-server |
| `observe.group.tier` | `ownership.tier` (`[SCHEMA]` 324–326) | group Settings | `critical\\|standard\\|best-effort` | absent | dashboard readiness (`readiness.ts` 210) | G | no | groups | never | F-server |
| `observe.group.access.roles` | `access.roles` (`[SCHEMA]` 307–312) | Access tab (not a value to cascade; `appliesTo: []`) | map `label→role` | absent | **none** as a setting; real roles are `project_collaborators` (`[DB]` 440–481) | G | no | none | always | **C**: a stored map that looks like grants but is not |
| `observe.group.variables` | `variables.vars` (`[SCHEMA]` 204–207) | Variables tab (group) | `Record<string,string>` | absent | **none** server-side; the runtime env chain is `environment_variables` + service env (`[DB]` 155) | G | yes (values) | none | never | **C/D**: a plaintext map next to the encrypted variables aggregate |
| `observe.service.tags/category/icon/color` | `services.metadata.*` (`[DB]` 337–346) | service header/edit | strings | null | UI only; also `metadata.resources` and `metadata.storage` are read by the runtime (`[RES]` 609–625, `[ACCESSOR]` 228–246) | S | no | all | never | **A**: `metadata` is both UI decoration and a runtime fallback source |
| `observe.service.storage` | `services.metadata.storage` / `services.metadata.customData.storage` (untyped jsonb, `[DB]` 337–346) | none | storage policy blob | absent | `[ACCESSOR]` 228–246 → storage binding; `docker-runner.helpers.ts` 122 | S | maybe | docker/swarm | never | **C**: two accepted locations inside `metadata`; the accessor's `input.storage` is never populated from the row (`ServiceRecordInput.storage`, 349) |
| `observe.project.notifications.*` | `projects.settings.enableSlackNotifications`, `slackWebhookUrl`, `notifyOnDeployment*`, `notifyOnServiceDown` | project settings | booleans/URL | — | `apps/api/shared/src/core/modules/notifications/alert-rules.ts#planAlertRuleChannels` (`[ENFORCE]` 189–218) | G | URL | all | never | Cross-ref project-level |
| `observe.project.email.*` | `enableEmailNotifications`, `emailRecipients` (`[ENFORCE]` 184–203) | project settings | boolean/string[] | — | **none**: no mail transport (`[ENFORCE]` 187) | G | no | none | never | F |

---

## 9. Findings

### (a) Fields that are today fake or browser-only

**No storage at all (or accepted but not persisted):**

| Field | Evidence |
|---|---|
| `environmentStrategies` | DTO only (`[SVC]` 47); no column; no reader; parity `pending` (`[PAR]` 145–148). `services.update` accepts it and `service.repository.update` spreads it into `.set()` (`service.repository.ts` 998–999), which has no such column |
| `runtime.autoscale.*` | `[MODEL]` 50–57, `[MOCK]` 54; `useSaveRuntimeConfig` never sends it (`[HOOKS]` 265–302) |
| `runtime.update.*` (strategy/surge/unavailable/rollback) | `[MODEL]` 86–91, `[MOCK]` 63; not saved; swarm config hardcoded (`swarm-runtime-runner.service.ts` 743–748) |
| `runtime.constraints[]` | `[MODEL]` 59–64, `[MOCK]` 64; placement panel (`[RTV]` 743–880); never saved |
| `runtime.volumes[]` (dashboard form) | `[MODEL]` 66–72; volumes panel (`[RTV]` 897–1030); never saved; the real `builderConfig.volumes` is a different shape |
| `build.installCommand`, `build.buildCommand`, `build.outputDirectory`, `build.cache`, `build.timeoutMinutes`, `build.cpu`, `build.memoryMiB` | `[MODEL]` 29–45; annotated "Mock: everything else" in `[HOOKS]` 9–10; `buildPlan()` recomputes a plan the server never sees |
| health `type` and `headers` | `HealthConfig` (`domains/alerts/mock-data.ts` 293–306); `type` only selects which columns are written; `headers` goes nowhere |
| deploy-hook panel token | real columns (`[DB]` 373–376) but the panel reads a generated mock token (`[HOOKS]` 370–403, `[MOCK]` 263–308) |
| Build-tab "Builder" select | `BuildConfig.builder` (`[MODEL]` 30) looks persisted but `useSaveBuildConfig` never sends `builderId` (`[HOOKS]` 157–169), so switching it only changes the browser's `buildPlan()` |
| drift, revisions, build cache/history/runs | all mock stores (`[MOCK]` 81–82, 213, 271, 317, 365); no table/procedure |
| `healthCheckMethod`, `healthCheckScheme`, `healthCheckHost`, `healthCheckExpectedText` | columns exist with defaults but no control and no save path (health save sends only 8 fields, `[HLTH]` 243–262) |
| `services.preview.subdomainTemplate` | stored, defaulted, never read |

**Browser-only policy engines:** group settings are resolved by
`[TSET]#resolveSetting`, `[AVAIL]#availabilityOf`, `[POL]#constraintOf/effectiveValue/
allowedSet/blocksDeploy`, and validated by `[TSET]#validateWrite`. Of these,
`violationsOf`/`blocksDeploy` (`[POL]` 435, 472) have **no caller** (not even in the
dashboard), so a policy violation never blocks a deploy. The server only enforces
`keepsValue` on write (`[GRPREPO]` 80, 364–378, 565–575).

**Controls on no Settings page:** `[SCHEMA]` 41–44 states that `previews.*`,
`providers.allow.*` and `access.roles` are on no *settings page*; `pagesFor` renders only
page keys (`apps/dashboard/src/domains/tree/components/settings/pages.ts` 24–41). The six
`previews.ttl/urlPattern/maxConcurrent/protection/approval/dependencies/secrets` keys are
still editable from the group **Previews** tab (`previews-panel.tsx` 26–60, 295–421) and
are consumed by that panel only. `providers.allow.*` has no editor (it survives only as
`LEGACY_ALLOW_KEYS` narrowing in `[POL]` 25–34) and `access.roles` has no editor either —
the Access page is `app/(app)/access/page.tsx`, backed by real roles, not this map.

### (b) Fields stored redundantly

| Concept | Copies |
|---|---|
| Dockerfile / compose path | `providerConfig.dockerfilePath`, dashboard `BuildConfig.dockerfilePath` (doubles as compose file, `[MODEL]` 32,392–396), `builderConfig.composeFile`, static `builderConfig.outputDir` |
| Root directory | `providerConfig.rootPath`, `providerConfig.buildContext`, dashboard `BuildConfig.rootDirectory` |
| Auto deploy | `providerConfig.autoSyncEnabled`, dashboard `BuildConfig.autoDeploy`, `environments.rules.autoDeployEnabled`, `projects.settings.autoDeployEnabled` (`[ENFORCE]` 49–53 says the last is dead) |
| Watch paths | `providerConfig.watchPaths`, dashboard `BuildConfig.watchPaths` (round-trips), `webhooks.settings.branches` (unrelated) |
| Build args | `builderConfig.buildArgs` (`Record`), dashboard `BuildArg[]` with a `secret` flag that is dropped on save |
| Port | `services.port`, `builderConfig.ports[0]`, `healthCheckPort`, `service_ports` + `service_port_mappings` |
| Volumes | `builderConfig.volumeMounts` (legacy strings), `builderConfig.volumes` (typed), dashboard `VolumeConfig[]`, `service_dependencies.target_config` volumes |
| Replicas | `services.replicas`, `builderConfig.replicas` (kubernetes; `[ACCESSOR]` 418–421 reads it as a fallback), `service_environments.overrides.replicas`, `environments.rules.replicas`, `projects.settings.environments.<env>.replicas` |
| Strategy | `builderConfig.strategy`, `environmentStrategies`, `environments.rules.deploymentStrategy`, `environments.deploymentConfig.deploymentStrategy`, `projects.settings.deploymentStrategy`, group `releases.rollout`, manifest `preview.strategy` |
| TTL | `previews.ttl` (`6h…`), template `ttlHours`, manifest `ttlHours`, `environments.trigger.ttlHours`, `projects.settings.autoCleanupDays` (days) |
| Disable service in env | `service_environments.is_enabled`, `overrides.disabled`, `services.isActive`, `environments.isActive` |
| Environment identity | `environments` table + `group_environments` + `group_service_environments`; preview envs add `preview_environments` |
| Project default limits | `projects.settings.defaultCpuLimit/defaultMemoryLimit` (read, `[ENFORCE]` 162–171) and the service-level `services.metadata.resources` fallback (`[RES]` 609–625) |
| Preview branch policy | `providerConfig.previewBranches`, `services.preview`, manifest `preview`, group `previews.*`, template `previewTemplateConfig` |

Also note **stale parity claims** (the table says `pending`/`plan` but the code differs):
`builderConfig.gracefulShutdownSeconds` is consumed by the swarm runner
(`swarm-runtime-runner.service.ts` 787), and `providerConfig.rootPath/buildContext`
are marked `plan` yet no builder applies them; conversely `builderConfig.args` is
marked `plan` and appears in `effectiveConfig` but no runner executes it.

### (c) Fields with no consumer

No reader in either tier (stored, or schema-only):

`builderConfig.composeFile`, `.composeContent`, `.appName`, `.composeProjectName`,
`.profiles`, `.environment`, `.declaredServices`, `.subServices`, `.autoDeploySubtree`,
`.previewScope`, `.strategy`, `.args` (recorded only), `.volumes` (typed; only teardown
reads it), plus every unavailable-runner field (`namespace`, `deploymentName`,
`serviceAccountName`, `queueName`, `concurrency`, `maxRetries`, `jobName`,
`datacenter`, `nomadNamespace`, `outputDir`, `indexFile`, `errorPage`, mock fields).

Service columns: `environmentStrategies` (no column), `resourceLimits.storage`
(refused on write), `traefikConfig` (refused), `deploymentRetention.cleanupSchedule`,
`metadata.customData`/`tags`/`category`/`icon`/`color` (UI), `implementsContract`
(only the preview dry-run), `preview.subdomainTemplate`.

Group keys with no server consumer (dashboard-only): `network.*` (6),
`routing.middlewares`, `runner.engine/restart/nonRoot/readOnlyRoot`,
`source.trigger/builder`, `releases.rollout/approvals`, `placement.regions`,
`operations.backups`, `variables.vars`, `access.roles`, `providers.allow.*`
(legacy narrowing only), and the group `previews.*` (consumed by the Previews panel,
not by any deploy path). With **no consumer at all**: `operations.backups`, `access.roles`
and `providers.allow.*` (no editor, no reader); `variables.vars` is rendered and
resolved by the browser cascade but never becomes a workload environment variable.

Project/environment: `deployTimeoutMinutes`, `maxInstances`, `healthCheckEnabled`,
`rollbackEnabled`, `environments.resourceLimits`, `previewSettings.*`, `domainConfig.*`,
`networkConfig.*`, manifest `preview.dependencyMode/ttlHours/quota`, template
`ttlHours/autoDeleteOnMerge/OnClose/envOverlayStrategy`, `enableHttpsRedirect`,
`allowedDomains`, `ipWhitelist`, `enableBasicAuth`, `basicAuth*`, `enableRollback`,
`healthCheckTimeout` project key.

`[ENFORCE]` is itself stale on one key: it says `requireApprovalForProduction` is not
checked (`[ENFORCE]` 113–117), but `deployment.service.ts` 1676–1685 gates production
deploys on it through `requiresProductionApproval`. Treat `[ENFORCE]` as a hint, not
proof.

Two settings are **partially** consumed and must not be deleted:
`providerConfig.previewBranches` (GitHub push previews only) and
`services.preview.backendResolution`/`linkedServices` (preview dry-run + manifest diff
only, not the deploy path).

Dead helper worth deleting with the migration: `[WRITE]#planServiceConfigWrite`
(67–116) has no caller — the BFF merges `{...stored, ...patch}` itself
(`apps/api/tier/bff/src/modules/projects/services/projects-write.service.ts` 331–370)
and the owner validates the merged object, which is also why a field the screen omitted
can never be cleared (doc 20 §20.8.1).

### (d) Proposed `appliesWhen` / `requires` for the 10 most conditional fields

Conditions use the doc-20 DSL (§20.3.3) and read resolved keys.

1. **`build.dockerfilePath`**
   `appliesWhen: { op: 'builder', values: ['dockerfile'] }`
   plus `requires: { op: 'eq', key: 'source.kind', value: 'git' }`.
   Today: one control labelled Dockerfile *or* compose file (`[BFV]` 275–288).
2. **`build.composeFile`**
   `appliesWhen: { any: [{ op: 'builder', values: ['docker_compose'] }, { op: 'runner', values: ['compose', 'orchestrator'] }] }`.
   Today: never read (`[PAR]` 261), which is why compose deploys use the legacy Dockerfile path.
3. **`build.installCommand` / `build.buildCommand` / `build.outputDirectory`**
   `appliesWhen: { op: 'builder', values: ['nixpacks', 'railpack', 'buildpacks', 'static'] }`
   and, for `outputDirectory` only, `{ op: 'builder', values: ['static'] }`.
   Today: `builderFields()` in `[MODEL]` 321–335 is the only gate, browser-only.
4. **`build.args` (build args)**
   `appliesWhen: { any: [{ op: 'builder', values: ['dockerfile', 'docker_compose'] }, { op: 'primitive', values: ['function'] }] }`
   `checks: [{ code: 'unique', message: 'Build argument names must be unique.', by: ['key'] }]`,
   plus a per-row check on `rows[].key` using `{ op: 'matches', pattern: '^[A-Za-z_][A-Za-z0-9_]*$' }`
   (§20.3.5 needs `fields[].checks` for this; today only `RowsControl.uniqueBy` exists).
   Today: server accepts any record key (`[RC]` 108), browser rule `[MODEL]#validateBuild` 294–304.
5. **`runtime.update.maxSurge` / `maxUnavailable`**
   `appliesWhen: { op: 'eq', key: 'runtime.update.strategy', value: 'rolling' }`
   `checks: [{ code: 'rolling-progress', message: 'Allow at least one extra or one unavailable instance.', when: { all: [{ op: 'eq', key: 'runtime.update.maxSurge', value: 0 }, { op: 'eq', key: 'runtime.update.maxUnavailable', value: 0 }] } }]`.
   Today: browser-only (`[MODEL]#validateRuntime` 237–244); fields not stored.
6. **`runtime.autoscale.*`**
   `appliesWhen: { op: 'truthy', key: 'runtime.autoscale.enabled' }`
   `requires: { not: { op: 'in', key: 'primitive', values: ['database', 'cache', 'queue', 'object-storage', 'search'] } }`
   `checks: [{ code: 'autoscale-order', message: 'The maximum must be at least the minimum.', path: 'runtime.autoscale.max', when: … }]`.
   The `when` needs a **new op** (`{ op: 'lt-key', keys: ['runtime.autoscale.max', 'runtime.autoscale.min'] }`): §20.3.3's `lt` compares a key to a literal, not to another key.
   Today: browser-only, and the "DB is never scaled" rule is a constant in
   `PRIMITIVES[].defaultReplicas` (`types.ts` 76–92).
7. **`health.path` / `method` / `scheme` / `host` / `port` / `expectedStatus` / `expectedText`**
   `appliesWhen: { op: 'eq', key: 'health.kind', value: 'http' }`
   `health.command` `appliesWhen: { op: 'eq', key: 'health.kind', value: 'command' }`
   `checks: [{ code: 'probe-timeout', message: 'The timeout must be shorter than the interval.', path: 'health.timeoutSeconds', when: { op: 'lt-key', keys: ['health.timeoutSeconds', 'health.intervalSeconds'] } }]` (same missing op).
   Today: `healthCheckCommand` implicitly wins, and the "timeout < interval" rule is browser-only (`apps/dashboard/src/domains/source/runner.ts#runnerProblems`).
8. **`runtime.processes[]`**
   `appliesWhen: { op: 'count', key: 'runtime.processes', cmp: 'gt', value: 0 }`
   `checks: [{ code: 'exactly-one', message: 'Exactly one web process is required.', among: ['processes[].role=web'] }]`
   `requires: { not: { op: 'in', key: 'runner', values: ['compose', 'orchestrator', 'static', 'mock'] } }`.
   Today: the exactly-one-web rule is `[PROC]#serviceTopologyIssues` 92–100, run at write.
9. **`preview.backend.database`**
   `appliesWhen: { op: 'in', key: 'preview.backend.mode', values: ['staging', 'isolated', 'ephemeral'] }`
   `checks: [{ code: 'reused-resource-not-seeded', message: 'A reused resource cannot be seeded.', when: { all: [{ not: { op: 'in', key: 'preview.backend.mode', values: ['isolated', 'ephemeral'] } }, { op: 'eq', key: 'preview.backend.database.mode', value: 'seeded' }] } }]`.
   Today: `preview-run.plan.ts#assertPreviewRunSafe` 73–125 refuses at run time.
10. **`preview.group.*` (enabled/baseline/ttl/…)**
    `appliesWhen: { op: 'truthy', key: 'preview.group.enabled' }` and
    `supports: { runners: ['manual', 'compose', 'orchestrator'] }`;
    `preview.group.dependencies` also
    `optionRules: [{ value: 'read-write', availableWhen: { not: { op: 'eq', key: 'preview.group.baseline', value: 'production' } } }]`.
    Today: `requires: previewsOn` in `[SCHEMA]` 227–305, `optionRules` 282–305, all browser-only.

Bonus (the highest-risk one outside the ten): **`runtime.resources.storage`** should be
`appliesWhen: { op: 'primitive', values: ['database'] }` **and** `requires: { op: 'set', key: 'runtime.volumes' }`,
with a writer refusal until a volume actually enforces a quota — today it is refused
unconditionally (`[REFUSE]` 30–36) while the UI still renders a storage field.

---

## 10. Migration notes for the registry

- **Key collisions to resolve before P1:** `dockerfilePath` (Dockerfile vs compose),
  `args` (container argv vs build args), `strategy` (rollout vs per-env vs project),
  `ttl` (hours vs days vs enum), `urlPattern` (`{token}` vs `{{token}}`),
  `networkMode` (docker mode vs group security boundary), `maxRetries`
  (worker config vs restart attempts), `replicas` (five homes).
- **Do not trust `SERVICE_CONFIG_PARITY` as a binding source.** It is stale for
  `gracefulShutdownSeconds`, `rootPath`, `buildContext`, `args`, `customDomains`,
  `previewBranches` (absent from the table entirely) and `deployHook*` (absent).
  Regenerate from §1–§8 and keep the tests.
- **`rootPath`/`buildContext`/`args` must either gain a consumer or become
  `consumer: 'none'`.** They are the clearest cases of a plan key with no executor.
- **The two environment models** (`environments` table vs `group_environments`) and
  the two preview models (`services.preview` vs template/manifest/group) cannot be
  folded by key-renaming alone; each needs its own `migrate.ts` branch.
- **Group settings are values, not deploy inputs.** Until a server resolver reads
  `group_settings`, every group key is `consumer: 'none'` (or `project` for the ones
  the browser uses to render readiness), even though the doc-20 registry models them
  as inherited values.
- **Two product rules need an op doc 20 does not define:** cross-key numeric
  comparison for `health.timeoutSeconds < health.intervalSeconds` and
  `runtime.autoscale.min ≤ max` (§20.3.3 `lt/lte/gt/gte` compare a key to a literal).
  Add `lt-key`/`gt-key` (or a closed `fn` check in `evaluate.ts`) before P0, or the
  two rules stay browser-only for another phase.

## Implementation note (2026-11-28)

The first registry slice lives in `packages/contracts/entities/src/entities/settings/` with 15
keys. Four inventory keys are deliberately `consumer: 'none'` and therefore not settable:
`source.rootPath`, `build.composeFile`, `build.args` (and `buildContext` when it is added).
The DSL gained `compare` (key-to-key numeric) because `timeout < interval` and `min <= max` cannot
be expressed with literal comparisons.

## Facts gap found while wiring the read model (2026-11-29)

Validation reads `CapabilityFacts`, but a `services` row does not carry a runner or a stack:
the columns are `builder_id`, `provider_id`, `type`, `group_id`. `runner`, `stack` and
`primitive` come from the group blueprint / tree policy today, and nothing on the service
records what the last deployment actually used.

Before the settings write path can gate on `supports`, the read model needs one explicit facts
source (service row + its group blueprint + the last deployment's runner), and it must be a
port the service takes, not a guess. Until then, `validateSettings` is used with the facts the
caller already has, and a missing fact is a refusal rather than a default.

Update (2026-11-29): the facts port now reads the service row (`builder_id`, `provider_id`,
`type`, `group_id`) and its group blueprint (`stack`, `primitive`, `runner_kind`). The runner
falls back to `swarm` when the group declares none; the last deployment's actual runner is still
not consulted, so a service whose blueprint is absent validates against the platform default.
That is recorded as a known limitation until the deployment record is joined.
