import { Context, Effect } from 'effect'

import {
    deployerManifestSchema,
    type ManifestApplyInput,
    type ManifestApplyResult,
    type ManifestDrift,
    type ManifestGenerateResult,
    type ManifestPlan,
    type ManifestPlanInput,
    type ServiceCreateInput,
} from '@deployer/project-contracts'

import {
    ProjectConflict,
    ProjectInvalid,
} from '@/modules/project/domain/project.errors'
import type { Actor } from '@project/core/utils/actor.utils'

import {
    ProjectService,
    type ProjectManifestLock,
} from '@/modules/project/services/project.service'
import { ServiceService } from '@/modules/service/services/service.service'

import {
    defaultProviderConfig,
    defaultRunnerConfig,
} from '@/modules/service/services/service-config-defaults'

import {
    diffManifest,
    generateManifest,
    hashManifest,
    type ManifestState,
    type ServiceWrite,
} from './manifest-diff'

/** The state a plan/apply/drift reads, loaded through the existing services. */
function loadState(projectId: string, actor: Actor, environment: string) {
    return Effect.gen(function* () {
        const projects = yield* ProjectService
        const services = yield* ServiceService

        const project = yield* projects.getProjectById(projectId, actor.userId)
        const lock = yield* projects.getManifestLock(projectId, actor.userId)
        const environments = yield* projects.listEnvironments(
            projectId,
            actor.userId
        )
        const page = yield* services.listServices(
            {
                filter: {
                    projectId: { operator: 'eq', value: projectId },
                },
                limit: 100,
                offset: 0,
            },
            actor
        )

        const projectEnv = settingsEnv(project.settings, environment)

        const stateServices = yield* Effect.forEach(page.data, (service) =>
            Effect.gen(function* () {
                const edges = yield* services.getDependencies(
                    service.id,
                    actor.userId
                )
                return {
                    id: service.id,
                    name: service.name,
                    type: service.type,
                    description: service.description,
                    providerId: service.providerId,
                    providerConfig: service.providerConfig as Record<
                        string,
                        unknown
                    > | null,
                    builderId: service.builderId,
                    builderConfig: service.builderConfig as Record<
                        string,
                        unknown
                    > | null,
                    port: service.port,
                    environmentVariables: service.environmentVariables,
                    resourceLimits: service.resourceLimits,
                    healthCheckPath: service.healthCheckPath,
                    healthCheckInterval: service.healthCheckInterval,
                    healthCheckTimeout: service.healthCheckTimeout,
                    healthCheckRetries: service.healthCheckRetries,
                    customDomains: service.customDomains,
                    preview: service.preview,
                    metadata: service.metadata,
                    dependsOn: edges.dependencies.map((dependency) => ({
                        id: dependency.id,
                        name:
                            dependency.dependsOnService?.name ??
                            dependency.dependsOnServiceId,
                        targetConfig:
                            (dependency.targetConfig as ManifestState['services'][number]['dependsOn'][number]['targetConfig']) ??
                            null,
                    })),
                }
            })
        )

        if (page.meta && 'total' in page.meta && page.meta.total > 100) {
            return yield* Effect.fail(
                new ProjectInvalid({
                    reason:
                        'Manifest plan/apply supports up to 100 services per project; split the project before adopting it as a file.',
                })
            )
        }

        return {
            project: {
                name: project.name,
                description: project.description,
                baseDomain: project.baseDomain,
                env: projectEnv,
                lock: lock as ProjectManifestLock | null,
            },
            environments: environments.map((entry) => ({
                id: entry.id,
                name: entry.name,
                kind: entry.kind,
                description: entry.description ?? null,
            })),
            services: stateServices,
            // Verified project domains are owned by the DNS flow; the manifest
            // describes them but this slice does not reconcile them.
            projectDomains: [],
        }
    })
}

function settingsEnv(
    settings: Record<string, unknown> | null | undefined,
    environment: string
): Record<string, string> {
    if (!settings) return {}
    const scoped = settings[`${environment}EnvironmentVariables`]
    return {
        ...((settings.defaultEnvironmentVariables as
            | Record<string, string>
            | undefined) ?? {}),
        ...((scoped as Record<string, string> | undefined) ?? {}),
    }
}

function describeIssues(issues: ManifestPlan['issues']): string {
    return issues
        .filter((issue) => issue.severity === 'error')
        .map((issue) => `${issue.path}: ${issue.message}`)
        .join('; ')
}

/** The declarative config use cases: plan (no effects), apply, generate, drift. */
export class ManifestServiceImpl {
    plan(projectId: string, actor: Actor, input: ManifestPlanInput) {
        return Effect.gen(function* () {
            const manifest = deployerManifestSchema.parse(input.manifest)
            const state = yield* loadState(
                projectId,
                actor,
                input.environment
            )
            return diffManifest(state, manifest, {
                projectId,
                environment: input.environment,
                pullRequestNumber: input.pullRequestNumber,
                branch: input.branch,
                environmentVariables: input.environmentVariables,
                lock: state.project.lock,
            }).view
        })
    }

    apply(projectId: string, actor: Actor, input: ManifestApplyInput) {
        return Effect.gen(function* () {
            const projects = yield* ProjectService
            const services = yield* ServiceService

            const manifest = deployerManifestSchema.parse(input.manifest)
            const state = yield* loadState(
                projectId,
                actor,
                input.environment
            )
            const diff = diffManifest(state, manifest, {
                projectId,
                environment: input.environment,
                pullRequestNumber: input.pullRequestNumber,
                branch: input.branch,
                environmentVariables: input.environmentVariables,
                lock: state.project.lock,
            })

            // Refuse an invalid manifest BEFORE any effect, and refuse a plan
            // the caller did not approve.
            if (diff.view.summary.errors > 0) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: `Manifest has unresolved errors: ${describeIssues(diff.view.issues)}`,
                    })
                )
            }
            if (
                input.expectedPlanHash !== undefined &&
                input.expectedPlanHash !== diff.view.planHash
            ) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason:
                            'The plan changed since it was approved (expectedPlanHash mismatch). Re-run plan and approve the new diff.',
                    })
                )
            }

            const applied: ManifestApplyResult['applied'] = []
            const skipped: ManifestApplyResult['skipped'] = diff.view.changes
                .filter((change) => change.action === 'remove')
                .map((change) => ({
                    name: change.name,
                    reason:
                        'Removal never deletes; remove it from the file is a no-op for live state.',
                }))

            // 1) Project fields.
            if (diff.projectWrite) {
                yield* projects.updateProject(
                    projectId,
                    actor.userId,
                    diff.projectWrite,
                    'manifest'
                )
                applied.push({
                    entity: 'project',
                    name: manifest.project.name,
                    action: 'update',
                })
            }

            // 2) Environments.
            const environmentByName = new Map(
                state.environments.map((entry) => [entry.name, entry])
            )
            for (const environment of diff.environmentWrites.create) {
                yield* projects.createEnvironment(
                    projectId,
                    actor.userId,
                    {
                        name: environment.name,
                        kind: environment.kind as
                            | 'stable'
                            | 'preview'
                            | 'ephemeral',
                        description: environment.description,
                    },
                    'manifest'
                )
                applied.push({
                    entity: 'environment',
                    name: environment.name,
                    action: 'create',
                })
            }
            for (const environment of diff.environmentWrites.update) {
                const current = environmentByName.get(environment.name)
                if (!current) continue
                yield* projects.updateEnvironment(
                    projectId,
                    actor.userId,
                    current.id,
                    {
                        kind: environment.kind,
                        description: environment.description,
                    },
                    'manifest'
                )
                applied.push({
                    entity: 'environment',
                    name: environment.name,
                    action: 'update',
                })
            }

            // 3) Services: create first (dependencies may point at them), then
            // update. Nothing is deleted.
            const idByName = new Map(
                state.services.map((service) => [service.name, service.id])
            )
            for (const write of diff.serviceWrites) {
                if (write.action === 'create' && write.create) {
                    const create = write.create
                    const created = yield* services.createService(
                        withRunnerDefaults(create, projectId),
                        actor.userId
                    )
                    idByName.set(write.name, created.id)
                    applied.push({
                        entity: 'service',
                        name: write.name,
                        action: 'create',
                    })
                    continue
                }
                const id = idByName.get(write.name)
                if (!id) continue
                yield* services.updateService(
                    id,
                    write.update as never,
                    actor.userId,
                    'manifest'
                )
                applied.push({
                    entity: 'service',
                    name: write.name,
                    action: 'update',
                })
            }

            // 4) Dependency edges + their PROJ-164 policy.
            const serviceId = (name: string): string | null =>
                idByName.get(name) ?? null
            for (const add of diff.dependencyWrites.add) {
                const from = serviceId(add.service)
                const to = serviceId(add.dependsOn)
                if (!from || !to) continue
                yield* services.addDependency(
                    from,
                    to,
                    true,
                    add.targetConfig,
                    actor.userId,
                    'manifest'
                )
                applied.push({
                    entity: 'dependency',
                    name: `${add.service} -> ${add.dependsOn}`,
                    action: 'create',
                })
            }
            for (const update of diff.dependencyWrites.update) {
                const from = serviceId(update.service)
                if (!from) continue
                yield* services.updateDependency(
                    from,
                    update.dependencyId,
                    { targetConfig: update.targetConfig },
                    actor.userId,
                    'manifest'
                )
                applied.push({
                    entity: 'dependency',
                    name: `${update.service} -> ${update.dependsOn}`,
                    action: 'update',
                })
            }
            for (const remove of diff.dependencyWrites.remove) {
                const from = serviceId(remove.service)
                if (!from) continue
                yield* services.removeDependency(
                    from,
                    remove.dependencyId,
                    actor.userId,
                    'manifest'
                )
                applied.push({
                    entity: 'dependency',
                    name: `${remove.service} -> ${remove.dependsOn}`,
                    action: 'update',
                })
            }

            // 5) The lock: written LAST, so a failure mid-apply does not claim
            // the file was applied.
            const appliedAt = new Date().toISOString()
            yield* projects.setManifestLock(projectId, actor.userId, {
                managed: true,
                manifestHash: hashManifest(manifest),
                manifest: manifest as unknown as Record<string, unknown>,
                resolvedConfig: diff.resolvedConfig as unknown as ProjectManifestLock['resolvedConfig'],
                appliedAt,
                appliedBy: actor.userId,
            })
            applied.push({
                entity: 'lock',
                name: 'project',
                action: 'create',
            })

            return {
                projectId,
                manifestHash: diff.manifestHash,
                planHash: diff.view.planHash,
                appliedAt,
                applied,
                skipped,
                issues: diff.view.issues,
            } satisfies ManifestApplyResult
        })
    }

    generate(
        projectId: string,
        actor: Actor,
        query: { envValues: 'placeholder' | 'literal' }
    ) {
        return Effect.gen(function* () {
            const state = yield* loadState(projectId, actor, 'production')
            const generated = generateManifest(state, query.envValues)
            return {
                manifest: generated.manifest,
                manifestHash: hashManifest(generated.manifest),
                issues: generated.issues,
            }
        })
    }

    drift(projectId: string, actor: Actor) {
        return Effect.gen(function* () {
            const state = yield* loadState(projectId, actor, 'production')
            const lock = state.project.lock
            if (!lock) {
                return {
                    projectId,
                    managed: false,
                    appliedAt: null,
                    manifestHash: null,
                    drifted: false,
                    changes: [],
                } satisfies ManifestDrift
            }
            const parsed = deployerManifestSchema.safeParse(lock.manifest)
            if (!parsed.success) {
                return {
                    projectId,
                    managed: true,
                    appliedAt: lock.appliedAt,
                    manifestHash: lock.manifestHash,
                    drifted: true,
                    changes: [
                        {
                            entity: 'lock',
                            name: 'project',
                            action: 'update',
                            fields: ['manifest'],
                        },
                    ],
                } satisfies ManifestDrift
            }
            const diff = diffManifest(state, parsed.data, {
                projectId,
                environment: 'production',
                lock,
            })
            const changes = diff.view.changes
                .filter((change) => change.action !== 'unchanged')
                .map((change) => ({
                    entity: change.entity,
                    name: change.name,
                    action: change.action,
                    fields: change.fields.map((entry) => entry.field),
                }))
            return {
                projectId,
                managed: true,
                appliedAt: lock.appliedAt,
                manifestHash: lock.manifestHash,
                drifted: changes.length > 0,
                changes,
            } satisfies ManifestDrift
        })
    }
}

/** Merge a partial manifest provider/runner config over the platform defaults. */
function withRunnerDefaults(
    create: NonNullable<ServiceWrite['create']>,
    projectId: string
): ServiceCreateInput {
    return {
        ...create,
        projectId,
        providerId: create.providerId as ServiceCreateInput['providerId'],
        builderId: create.builderId as ServiceCreateInput['builderId'],
        type: create.type as ServiceCreateInput['type'],
        providerConfig: {
            ...defaultProviderConfig(
                create.providerId as ServiceCreateInput['providerId']
            ),
            ...create.providerConfig,
        },
        builderConfig: {
            ...defaultRunnerConfig(
                create.builderId as ServiceCreateInput['builderId']
            ),
            ...create.builderConfig,
        },
        preview: create.preview ?? undefined,
      } as ServiceCreateInput
}

/** The manifest service's public surface is exactly the implementation. */
export type ManifestServiceShape = ManifestServiceImpl

export class ManifestService extends Context.Service<
    ManifestService,
    ManifestServiceShape
>()('project/ManifestService') {
    static readonly live: ManifestServiceShape = new ManifestServiceImpl()
}
