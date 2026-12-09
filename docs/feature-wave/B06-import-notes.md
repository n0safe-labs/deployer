# B06 — provider importers: integration notes

This wave adds file-first importers for Heroku `app.json`, Render
`render.yaml`, Vercel `vercel.json` and Fly `fly.toml`, plus an optional
token-backed live read for each provider. The dashboard page and the
`@deployer/deployer-config` package are implemented in this branch; the BFF
implementation and the two shared registrations below are **snippets** because
those files are outside this workstream.

## What the package exports (already implemented)

`packages/deployer-config/src/imports/index.ts` now exports:

- `importDeployerConfig(source, text, options)` for `compose | coolify | dokploy | heroku | render | vercel | fly`.
- `importHerokuAppJson`, `importRenderYaml`, `importVercelConfig`, `importFlyConfig` (each returns a `ConfigImportDraft`; `renderDeployerConfigYaml(draft.config)` is the validated YAML).
- `detectImportSource(filename, text)` (pure; `null` when ambiguous).
- `planImportApply(result, { previousManifestYaml })` (apply order, cutover, rollback, risk, plan hash).
- `importConfigToManifest(config)` — converts the generated `DeployerConfig` into the single-project object svc-project `manifest.plan` accepts.
- `parseDeployerConfig`, `hashImportYaml`, `importPlanHash`, `IMPORT_VALUE_PLACEHOLDER`.
- `fetchLiveImport(provider, { token, appName?, fetch?, now?, timeoutMs?, maxRetries?, maxPages? })` and the four provider clients under `live/`.

`apps/dashboard/src/app/(app)/import/page.tsx` already compiles against
`orpc.services.importConfig.preview/apply/live`; the preview itself is local
(no token, no upload) and only `apply`/`live` cross the network.

## 1. BFF dependency

`apps/api/tier/bff/package.json` does not declare `@deployer/deployer-config`
today. Add it to `dependencies` (internal packages use `*` in this repo):

```json
"@deployer/deployer-config": "*",
```

Then install so the workspace link and lockfile pick it up.

## 2. BFF service — exact imports and bodies

Create
`apps/api/tier/bff/src/modules/services/services/service-import.service.ts`.
The class form is mandatory (root `AGENTS.md`): `Context.Service` with
`static readonly live`.

```ts
import { ORPCError } from '@orpc/client'
import { Context, Effect } from 'effect'

import type {
    ImportConfigApplyInput,
    ImportConfigApplyOutput,
    ImportConfigLiveInput,
    ImportConfigLiveOutput,
    ImportConfigPreviewInput,
    ImportConfigPreviewOutput,
} from '@deployer/bff-contracts'
import {
    IMPORT_VALUE_PLACEHOLDER,
    LiveImportError,
    fetchLiveImport,
    importConfigToManifest,
    importDeployerConfig,
    parseDeployerConfig,
    planImportApply,
    type ConfigImportNeedsValue,
    type ConfigImportResult,
    type DeployerConfig,
    type ImportApplyPlan,
} from '@deployer/deployer-config'
import { deployerManifestSchema } from '@deployer/project-contracts'

import { ProjectReadsPort } from '@/clients/service-clients.ports'

/** The package keeps readonly arrays; the contract output is mutable. */
function screenPlan(plan: ImportApplyPlan): ImportConfigPreviewOutput['applyPlan'] {
    return {
        ...plan,
        steps: plan.steps.map((step) => ({
            ...step,
            blockedBy: [...step.blockedBy],
        })),
        risk: plan.risk.map((item) => ({ ...item })),
        cutover: {
            statement: plan.cutover.statement,
            steps: plan.cutover.steps.map((step) => ({ ...step })),
        },
        rollback: {
            ...plan.rollback,
            steps: plan.rollback.steps.map((step) => ({ ...step })),
            irreversible: [...plan.rollback.irreversible],
        },
    }
}

/** Placeholders cannot reach svc-project: apply is refused before any write. */
function unresolved(
    config: DeployerConfig
): ConfigImportNeedsValue[] {
    const entries: ConfigImportNeedsValue[] = []
    for (const project of config.projects) {
        for (const group of project.groups) {
            for (const service of group.services) {
                for (const variable of service.environmentVariables ?? []) {
                    if (variable.value !== IMPORT_VALUE_PLACEHOLDER) continue
                    entries.push({
                        service: service.name,
                        key: variable.key,
                        path: `$.projects.${project.name}.groups.${group.name}.services.${service.name}.environmentVariables.${variable.key}`,
                        secret: variable.secret,
                        reason:
                            'the generated file still contains IMPORT_NEEDS_VALUE; supply it and generate the file again',
                    })
                }
            }
        }
    }
    return entries
}

/** Parse the generated YAML and convert it to the project manifest shape. */
function manifestFor(yaml: string) {
    const config = parseDeployerConfig(yaml)
    if (config.projects.length !== 1) {
        throw new Error(
            'an import apply targets one project; generate one project per file'
        )
    }
    const parsed = deployerManifestSchema.safeParse(
        importConfigToManifest(config)
    )
    if (!parsed.success) {
        throw new Error(
            parsed.error.issues[0]?.message ??
                'the generated file cannot be expressed as a project manifest'
        )
    }
    return parsed.data
}

class ServiceImportServiceImpl {
    preview(input: ImportConfigPreviewInput): Effect.Effect<
        ImportConfigPreviewOutput,
        ORPCError
    > {
        return Effect.try({
            try: () => {
                const result = importDeployerConfig(
                    input.source,
                    input.text,
                    {
                        ...(input.projectName === undefined
                            ? {}
                            : { projectName: input.projectName }),
                        ...(input.groupName === undefined
                            ? {}
                            : { groupName: input.groupName }),
                        ...(input.repository === undefined
                            ? {}
                            : { repository: input.repository }),
                    }
                )
                const applyPlan = planImportApply(result)
                return {
                    yaml: result.yaml,
                    plan: applyPlan.summary,
                    warnings: result.warnings.map((warning) => ({
                        ...warning,
                    })),
                    needsValue: result.needsValue.map((entry) => ({
                        ...entry,
                    })),
                    applyPlan: screenPlan(applyPlan),
                }
            },
            catch: (error) =>
                new ORPCError('BAD_REQUEST', {
                    message:
                        error instanceof Error
                            ? error.message
                            : 'the import could not be parsed',
                }),
        })
    }

    apply(
        input: ImportConfigApplyInput
    ): Effect.Effect<ImportConfigApplyOutput, ORPCError> {
        return Effect.gen(function* () {
            const config = yield* Effect.try({
                try: () => parseDeployerConfig(input.yaml),
                catch: (error) =>
                    new ORPCError('BAD_REQUEST', {
                        message:
                            error instanceof Error
                                ? error.message
                                : 'the file is not a deployer.yaml',
                    }),
            })
            const needsValue = unresolved(config)
            const result: ConfigImportResult = {
                source: input.source,
                yaml: input.yaml,
                config,
                warnings: [],
                needsValue,
            }
            const importPlan = planImportApply(result, {
                previousManifestYaml: input.previousManifestYaml ?? null,
            })
            if (importPlan.planHash !== input.expectedPlanHash) {
                return yield* Effect.fail(
                    new ORPCError('CONFLICT', {
                        message:
                            'The generated file changed since it was previewed. Generate the preview again and re-approve its plan hash.',
                    })
                )
            }
            if (needsValue.length > 0) {
                return yield* Effect.fail(
                    new ORPCError('BAD_REQUEST', {
                        message: `${String(needsValue.length)} value(s) still contain IMPORT_NEEDS_VALUE; replace them before apply.`,
                    })
                )
            }

            const manifest = yield* Effect.try({
                try: () => manifestFor(input.yaml),
                catch: (error) =>
                    new ORPCError('BAD_REQUEST', {
                        message:
                            error instanceof Error
                                ? error.message
                                : 'the generated file cannot be applied',
                    }),
            })
            const projects = yield* ProjectReadsPort
            const plan = yield* projects.effect.manifest.plan({
                params: { projectId: input.projectId },
                body: { manifest },
            })
            const applied = yield* projects.effect.manifest.apply({
                params: { projectId: input.projectId },
                body: {
                    manifest,
                    // The hash svc-project computed for THIS plan; a diff that
                    // moved between plan and apply is refused by the owner.
                    expectedPlanHash: plan.planHash,
                },
            })
            return {
                applied: applied.applied.map((change) => ({ ...change })),
                planHash: plan.planHash,
                summary: plan.summary,
                rollback: {
                    previousManifestYaml: input.previousManifestYaml ?? null,
                    steps: importPlan.rollback.steps.map((step) => ({
                        ...step,
                    })),
                },
                cutoverSteps: importPlan.cutover.steps.map((step) => ({
                    ...step,
                })),
            }
        })
    }

    live(
        input: ImportConfigLiveInput
    ): Effect.Effect<ImportConfigLiveOutput, ORPCError> {
        return Effect.tryPromise({
            try: async () => {
                const { result } = await fetchLiveImport(input.provider, {
                    token: input.token,
                    ...(input.appName === undefined
                        ? {}
                        : { appName: input.appName }),
                    // Never log the token or write it anywhere.
                    now: () => new Date(),
                })
                const applyPlan = planImportApply(result)
                return {
                    yaml: result.yaml,
                    warnings: result.warnings.map((warning) => ({
                        ...warning,
                    })),
                    needsValue: result.needsValue.map((entry) => ({
                        ...entry,
                    })),
                    applyPlan: screenPlan(applyPlan),
                }
            },
            catch: (error) =>
                new ORPCError(
                    error instanceof LiveImportError &&
                        (error.status === 401 || error.status === 403)
                        ? 'UNAUTHORIZED'
                        : 'BAD_GATEWAY',
                    {
                        message:
                            error instanceof Error
                                ? error.message
                                : `${input.provider} live import failed`,
                    }
                ),
        })
    }
}

export type ServiceImportShape = ServiceImportServiceImpl

export class ServiceImportService extends Context.Service<
    ServiceImportService,
    ServiceImportShape
>()('bff/ServiceImportService') {
    static readonly live = ServiceImportServiceImpl
}
```

### Controller methods

`apps/api/tier/bff/src/modules/services/services.controller.ts` — add these
inside `ServicesController` (the imports of `requireAuth`, `accessDelegated`,
`procedure` and `DELEGATED` already exist):

```ts
import { ServiceImportService } from './services/service-import.service'

@Implement(contract.importConfig.preview)
importPreview() {
    return procedure(contract.importConfig.preview)
        .use(requireAuth())
        .use(accessDelegated(DELEGATED))
        .effect(function* ({ input }) {
            const service = yield* ServiceImportService
            return yield* service.preview(input)
        })
}

@Implement(contract.importConfig.apply)
importApply() {
    return procedure(contract.importConfig.apply)
        .use(requireAuth())
        .use(accessDelegated(DELEGATED))
        .effect(function* ({ input }) {
            const service = yield* ServiceImportService
            return yield* service.apply(input)
        })
}

@Implement(contract.importConfig.live)
importLive() {
    return procedure(contract.importConfig.live)
        .use(requireAuth())
        .use(accessDelegated(DELEGATED))
        .effect(function* ({ input }) {
            const service = yield* ServiceImportService
            return yield* service.live(input)
        })
}
```

### Module registration

`apps/api/tier/bff/src/modules/services/services.module.ts`:

```ts
import { ServiceImportService } from './services/service-import.service'

// providers array:
{ provide: ServiceImportService, useClass: ServiceImportService.live },

// createModuleContext(...,) argument list: add ServiceImportService
```

No new Nest module is needed: `ProjectReadsPort` is already provided by
`ProjectsModule`, and the controller is already registered.

The rollback snapshot is a `deployer.yaml` too: when a rollback is actually executed, convert it with `importConfigToManifest` before `manifest.plan`/`apply`.

## 3. Contract, already wired

`packages/contracts/bff/modules/services.ts` imports `importConfigContract`
from the new `services-import.ts` and mounts it as
`servicesContract.importConfig`. The module also re-exports the module's
schemas, so `@deployer/bff-contracts` exposes the types without editing
`packages/contracts/bff/index.ts`.

Paths:

- `POST /services/import/preview`
- `POST /services/import/apply`
- `POST /services/import/live`

## 4. Dashboard nav/help

No shared shell or `apps/dashboard/src/lib/nav.ts` change is required. The page
keeps the existing `/import` route and title "Import configuration"; only the
description and the panels inside `apps/dashboard/src/app/(app)/import/**`
changed in this workstream.

## 5. Docs pointer

When the BFF is wired, add the three procedures to
`docs/ORPC-TYPE-CONTRACTS.md` under the services namespace. The declarative
format reference (`docs/architecture/31-declarative-config.md`) can point at
`planImportApply` for the apply/cutover/rollback shape; no sidebar or docs file
is edited here.

## Honesty / refusal guarantees in this branch

- Preview is local: nothing is uploaded and no token is needed.
- The dashboard only shows an apply result after the BFF response; a missing
  BFF implementation surfaces as an error and never as success.
- The page disables apply while `needsValue` is non-empty or the plan hash is
  not typed exactly.
- The BFF snippet refuses a YAML whose hash moved and refuses any
  `IMPORT_NEEDS_VALUE` before calling svc-project.
- The final manifest hash (`planHash` in the apply result) is svc-project's
  hash; the import hash is only the file-confirmation token.
- Live clients never serialize tokens or secret values; `needsValue` carries
  the names only. Fly secrets are names by API design.
