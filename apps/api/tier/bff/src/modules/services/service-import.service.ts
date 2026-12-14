import { ORPCError } from '@orpc/client'
import { Context, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import type {
    ImportConfigApplyInput,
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

import { ProjectReadsPort } from '@/clients/service-clients.clients.port'

/** The package keeps readonly arrays; the contract output is mutable. */
function screenPlan(
    plan: ImportApplyPlan
): ImportConfigPreviewOutput['applyPlan'] {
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
function unresolved(config: DeployerConfig): ConfigImportNeedsValue[] {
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
                        reason: 'the generated file still contains IMPORT_NEEDS_VALUE; supply it and generate the file again',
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

type ImportError = ORPCError<string, unknown>

class ServiceImportServiceImpl {
    preview(
        input: ImportConfigPreviewInput
    ): Effect.Effect<ImportConfigPreviewOutput, ImportError> {
        return Effect.try({
            try: () => {
                const result = importDeployerConfig(input.source, input.text, {
                    ...(input.projectName === undefined
                        ? {}
                        : { projectName: input.projectName }),
                    ...(input.groupName === undefined
                        ? {}
                        : { groupName: input.groupName }),
                    ...(input.repository === undefined
                        ? {}
                        : { repository: input.repository }),
                })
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

    apply(input: ImportConfigApplyInput) {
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
    ): Effect.Effect<ImportConfigLiveOutput, ImportError> {
        return fromAbortable(
            async (signal) => {
                const { result } = await fetchLiveImport(input.provider, {
                    token: input.token,
                    ...(input.appName === undefined
                        ? {}
                        : { appName: input.appName }),
                    // The fiber's signal cancels the provider HTTP call.
                    signal,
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
            (error) =>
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
                )
        )
    }
}

export type ServiceImportShape = ServiceImportServiceImpl

export class ServiceImportService extends Context.Service<
    ServiceImportService,
    ServiceImportShape
>()('bff/ServiceImportService') {
    static readonly live = ServiceImportServiceImpl
}
