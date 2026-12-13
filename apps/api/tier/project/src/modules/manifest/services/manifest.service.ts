import { Context, Effect } from 'effect'

import {
    deployerManifestSchema,
    type ManifestApplyInput,
    type ManifestApplyResult,
    type ManifestDrift,
    type ManifestPlan,
    type ManifestPlanInput,
} from '@deployer/project-contracts'

import { ConfigRepoStore } from '@/modules/config-repo/repositories/config-revision.repository'
import {
    GroupStore,
    projectGroupTree,
} from '@/modules/group/repositories/group.repository'
import {
    ProjectConflict,
    ProjectInvalid,
} from '@/modules/project/domain/project/project.errors'
import { ProjectService } from '@/modules/project/services/project/project.service'
import { ServiceService } from '@/modules/service/services/service/service.service'

import type { Actor } from '@deployer/shared/core/utils/actor.utils'

import {
    diffManifest,
    generateManifest,
    hashManifest,
    type ManifestState,
} from './manifest-diff'
import { ReleasePolicyService } from './release-policy.service'

/** The state a plan/apply/drift reads, loaded through the existing services. */
function loadState(
    projectId: string,
    actor: Actor,
    environment: string | null
) {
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

        // The release policy is part of a service's description (WHEN it ships),
        // so the generator prints the saved document beside provider/builder.
        const releasePolicies = yield* ReleasePolicyService
        const savedPolicies = yield* releasePolicies.savedMany(
            page.data.map((service) => service.id)
        )

        // The tree is owner-scoped; the project's own group is its root and the
        // manifest describes what sits below it.
        const groups = yield* GroupStore
        const tree = yield* groups.tree(project.ownerId)
        const projectGroups = projectGroupTree(tree.groups, projectId)
        const stateGroups = projectGroups.groups
        const groupIdByServiceId = new Map(
            tree.services.map((row) => [row.id, row.groupId] as const)
        )

        const stateServices = yield* Effect.forEach(page.data, (service) =>
            Effect.gen(function* () {
                const edges = yield* services.getDependencies(
                    service.id,
                    actor.userId
                )
                return {
                    id: service.id,
                    name: service.name,
                    groupId: groupIdByServiceId.get(service.id) ?? null,
                    type: service.type,
                    description: service.description,
                    providerId: service.providerId,
                    providerConfig: service.providerConfig,
                    builderId: service.builderId,
                    builderConfig: service.builderConfig,
                    port: service.port,
                    environmentVariables: service.environmentVariables,
                    resourceLimits: service.resourceLimits,
                    healthCheckPath: service.healthCheckPath,
                    healthCheckInterval: service.healthCheckInterval,
                    healthCheckTimeout: service.healthCheckTimeout,
                    healthCheckRetries: service.healthCheckRetries,
                    customDomains: service.customDomains,
                    preview: service.preview,
                    release: savedPolicies.get(service.id) ?? null,
                    metadata: service.metadata,
                    dependsOn: edges.dependencies.map((dependency) => ({
                        id: dependency.id,
                        name: dependency.dependsOnService.name,
                        targetConfig:
                            (dependency.targetConfig as ManifestState['services'][number]['dependsOn'][number]['targetConfig']) ??
                            null,
                    })),
                }
            })
        )

        if ('total' in page.meta && page.meta.total > 100) {
            return yield* Effect.fail(
                new ProjectInvalid({
                    reason: 'Manifest plan/apply supports up to 100 services per project; split the project before adopting it as a file.',
                })
            )
        }

        return {
            project: {
                name: project.name,
                description: project.description,
                baseDomain: project.baseDomain,
                env: projectEnv,
                lock: lock,
            },
            environments: environments.map((entry) => ({
                id: entry.id,
                name: entry.name,
                kind: entry.kind,
                description: entry.description ?? null,
            })),
            groups: stateGroups,
            projectGroupId: projectGroups.projectGroupId,
            services: stateServices,
            // Verified project domains are owned by the DNS flow; the manifest
            // describes them but this slice does not reconcile them.
            projectDomains: [],
        }
    })
}

function settingsEnv(
    settings: Record<string, unknown> | null | undefined,
    environment: string | null
): Record<string, string> {
    if (!settings) return {}
    const defaults =
        (settings.defaultEnvironmentVariables as
            Record<string, string> | undefined) ?? {}
    if (environment === null) return { ...defaults }
    const scoped = settings[`${environment}EnvironmentVariables`]
    return {
        ...defaults,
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
            // An omitted environment is a real answer, not a missing one: the
            // screen applies a YAML file without naming an environment, so the
            // plan is environment-agnostic (only defaults, no scoped overlay).
            const environment = input.environment ?? null
            const manifest = deployerManifestSchema.parse(input.manifest)
            const state = yield* loadState(projectId, actor, environment)
            return diffManifest(state, manifest, {
                projectId,
                environment,
                pullRequestNumber: input.pullRequestNumber,
                branch: input.branch,
                environmentVariables: input.environmentVariables,
                lock: state.project.lock,
            }).view
        })
    }

    apply(projectId: string, actor: Actor, input: ManifestApplyInput) {
        return Effect.gen(function* () {
            // Same contract as plan: no environment means the file itself is
            // environment-agnostic; never invent production.
            const environment = input.environment ?? null
            const manifest = deployerManifestSchema.parse(input.manifest)
            const state = yield* loadState(projectId, actor, environment)
            const diff = diffManifest(state, manifest, {
                projectId,
                environment,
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
                        reason: 'The plan changed since it was approved (expectedPlanHash mismatch). Re-run plan and approve the new diff.',
                    })
                )
            }

            // One transaction: every write below lands together, or none does.
            // The writer is the SAME one `config-repo` apply uses, so the file
            // path and the API path cannot disagree about what "applied" means.
            const appliedAt = new Date().toISOString()
            const store = yield* ConfigRepoStore
            const result = yield* store.applyProjects([
                {
                    project: manifest.project.name,
                    ownerId: actor.userId,
                    projectId,
                    manifest: manifest,
                    manifestHash: diff.manifestHash,
                    resolvedConfig: diff.resolvedConfig,
                    diff,
                    appliedAt,
                    appliedBy: actor.userId,
                },
            ])
            const written = result.projects[0]

            return {
                projectId,
                manifestHash: diff.manifestHash,
                planHash: diff.view.planHash,
                appliedAt,
                applied: (written?.applied ??
                    []) as ManifestApplyResult['applied'],
                skipped: written?.skipped ?? [],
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
            // Generation reads live state; it has no requested environment, so
            // it must not scope values or previews to one.
            const state = yield* loadState(projectId, actor, null)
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
            // Drift compares the applied file with live state; no environment
            // was requested, so none is assumed.
            const state = yield* loadState(projectId, actor, null)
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

/** The manifest service's public surface is exactly the implementation. */
export type ManifestServiceShape = ManifestServiceImpl

export class ManifestService extends Context.Service<
    ManifestService,
    ManifestServiceShape
>()('project/ManifestService') {
    static readonly live: ManifestServiceShape = new ManifestServiceImpl()
}
