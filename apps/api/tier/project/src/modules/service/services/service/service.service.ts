import { Context, Effect, Option, Stream } from 'effect'

import type {
    ServiceProviderType,
    ServiceRunnerType,
} from '@deployer/contracts-common'
import type {
    ServiceEffectiveConfig,
    ServiceWithEffectiveConfig,
} from '@deployer/contracts-entities'
import {
    planVolumeLifecycle,
    projectPlanById,
    resolveSavedServiceVolumes,
    type PlanEntitlements,
} from '@deployer/contracts-entities'
import { serviceDraftSetupSchema } from '@deployer/contracts-entities/entities/service/index'
import type { ServiceDraftUpdateInput } from '@deployer/project-contracts'
import type { ServiceCatalogQuery } from '@deployer/project-contracts/modules/service/catalog'
import type { ServiceCreateInput } from '@deployer/project-contracts/modules/service/crud/create'
import type { ServiceUpdateInput } from '@deployer/project-contracts/modules/service/crud/update'
import type { ServiceDependencyTargetConfig } from '@deployer/project-contracts/modules/service/dependencies/shared'
import { defaultServiceDependencyTargetConfig } from '@deployer/project-contracts/modules/service/dependencies/shared'
import type {
    ServiceDraftAdoptLegacyBody,
    ServiceDraftListQuery,
} from '@deployer/project-contracts/modules/service/drafts/shared'
import type { ServiceListInput } from '@deployer/project-contracts/modules/service/list'
import type {
    ServiceStreamEvent,
    ServiceStreamQueryInput,
} from '@deployer/project-contracts/modules/service/streams/query'
import type {
    ConfigurationProviderType,
    ConfigurationRunnerType,
} from '@deployer/shared/core/modules/configuration/schemas/runtime-configuration.schema'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'
import {
    deployHookTokenDisplayPrefix,
    generateDeployHookToken,
    hashDeployHookToken,
} from '@deployer/shared/core/modules/secrets/deploy-hook-token'
import {
    type Actor,
    isPlatformAdmin,
} from '@deployer/shared/core/utils/actor.utils'

import { ActivityRecorder } from '@/modules/activity/services/activity-recorder.service'
import { recordConfigRevision } from '@/modules/config-history/record'
import {
    FILE_MANAGED_REMOVAL_REFUSAL,
    FILE_MANAGED_SERVICE_REFUSAL,
    isFileManagedServiceMetadata,
} from '@/modules/project/domain/managed'
import {
    checkServiceCreation,
    effectiveServiceLimit,
} from '@/modules/project/domain/plan/plan.policy'
import {
    projectRules,
    type ProjectAccess,
} from '@/modules/project/domain/project/project.entity'
import {
    ResourceNotFound,
    ProjectArchived,
    ProjectConflict,
    ProjectEntitlementExceeded,
    ProjectInvalid,
} from '@/modules/project/domain/project/project.errors'
import { configurationRule } from '@/modules/project/project-effects'
import { ProjectStore } from '@/modules/project/repositories/project.repository'
import {
    draftConflictError,
    draftNotReadyError,
} from '@/modules/service/domain/service-draft.errors'

import { CoreEventSync } from '@project/core/ports/core-event-sync.port'
import { RuntimeConfigurationAccessor } from '@project/core/ports/runtime-configuration-accessor.port'

import {
    ServiceStore,
    type ServiceStoreShape,
} from '../../repositories/service.repository'
import { PreviewTopologyService } from '../preview-topology/preview-topology.service'
import {
    defaultProviderConfig,
    defaultRunnerConfig,
} from '../service-config-defaults'
import { refusedServiceConfigFields } from '../service-config-refusals/service-config-refusals'
import {
    describeServiceConfigIssues,
    builderConfigIssues,
    builderExecutorIssues,
    patchConfigIssues,
    podConfigIssues,
    providerConfigIssues,
    providerExecutorIssues,
    serviceConfigIssues,
    topologyIssues,
} from '../service-config-validation/service-config-validation'
import { resolveDependencyGraph } from '../service-dependency-graph/service-dependency-graph'
import {
    emptyEffectiveConfig,
    foldServiceChain,
    mergeServiceConfig,
} from '../service-effective-config/service-effective-config'
import {
    ServiceEventService,
    type ServiceEventServiceImpl,
} from '../service-event.service'
import {
    orphanedRecordReason,
    releaseServiceDnsRecords,
} from '../service-network/service-network.service'

type StreamEventWithMeta<T extends object> = T & {
    sequence: number
    replayed: boolean
    emittedAt: Date
}

/** One row of the service dependency table, as the store returns it. */
type ServiceDependency = Effect.Success<
    ReturnType<ServiceStoreShape['getDependencies']>
>[number]

/** A node of the persisted subtree, as the store returns it. */
type SubtreeNode = NonNullable<
    Effect.Success<ReturnType<ServiceStoreShape['findWithSubtree']>>
>

/** Map a service provider type to the runtime configuration provider type. */
function mapProviderType(
    providerId: ServiceProviderType
): ConfigurationProviderType {
    if (providerId === 'github') return 'github'
    if (providerId === 'gitlab') return 'gitlab'
    if (providerId === 'gitea') return 'gitea'
    if (providerId === 'bitbucket') return 'bitbucket'
    return 'custom'
}

/** Map a service builder/runner type to the runtime configuration runner type. */
function mapRunnerType(builderId: ServiceRunnerType): ConfigurationRunnerType {
    if (builderId === 'static') return 'static'
    // manual / compose / orchestrator all deploy containers through docker —
    // `compose` manages a whole compose stack as one unit, `orchestrator`
    // manages individual sub-services. Both are docker-based runtimes.
    if (
        builderId === 'manual' ||
        builderId === 'compose' ||
        builderId === 'orchestrator'
    )
        return 'docker'
    return 'custom'
}

/**
 * Prove the caller may act on a project, through the shared access service.
 *
 * The level (`read`/`deploy`/`manage`/`admin`) is turned into the role set by
 * `projectRules`, so the policy is stated once and not re-spelled per call site.
 */
function assertProjectAccess(
    projectId: string,
    requesterId: string,
    access: ProjectAccess
) {
    return Effect.gen(function* () {
        const accessService = yield* ProjectAccessService
        const project = yield* accessService.assertProjectAccess(
            projectId,
            requesterId,
            projectRules.rolesFor(access)
        )
        // E02: the service tree writes through its own access wrapper, not the
        // project module's guard. Refuse a non-read here so service create,
        // update and delete cannot mutate an archived project either.
        if (access !== 'read' && project.archivedAt != null) {
            return yield* Effect.fail(new ProjectArchived({ projectId }))
        }
        return project
    })
}

/** Load a service, then prove the caller may act on its project. */
function assertServiceAccess(
    serviceId: string,
    requesterId: string,
    access: ProjectAccess
) {
    return Effect.gen(function* () {
        const services = yield* ServiceStore
        const service = yield* services.findById(serviceId)
        if (!service) {
            return yield* Effect.fail(
                new ResourceNotFound({ entity: 'Service', id: serviceId })
            )
        }
        yield* assertProjectAccess(service.projectId, requesterId, access)
        return service
    })
}

/** Who is writing: the dashboard/API (`ui`) or `deployer.yaml` apply (`manifest`). */
export type WriteOrigin = 'ui' | 'manifest'

/**
 * Refuse a dashboard write to a file-managed service (`FEAT-087`,
 * `DEC-FEAT-4`). Only the manifest apply path passes `origin: 'manifest'`; no
 * controller exposes that, so the lock cannot be bypassed over HTTP.
 */
function assertServiceWritable(
    service: { name: string; metadata: Record<string, unknown> | null },
    origin: WriteOrigin
) {
    if (origin === 'ui' && isFileManagedServiceMetadata(service.metadata)) {
        return Effect.fail(
            new ProjectConflict({
                reason: `${FILE_MANAGED_SERVICE_REFUSAL} (service "${service.name}")`,
            })
        )
    }
    return Effect.void
}

/** Removal never deletes a file-managed resource, whoever asks. */
function assertServiceRemovable(service: {
    name: string
    metadata: Record<string, unknown> | null
}) {
    if (isFileManagedServiceMetadata(service.metadata)) {
        return Effect.fail(
            new ProjectConflict({
                reason: `${FILE_MANAGED_REMOVAL_REFUSAL} (service "${service.name}")`,
            })
        )
    }
    return Effect.void
}

/** A service row plus its resolved (ancestors folded down) configuration. */
function loadServiceWithConfig(id: string) {
    return Effect.gen(function* () {
        const services = yield* ServiceStore
        const service = yield* services.findById(id)
        if (!service) {
            return yield* Effect.fail(
                new ResourceNotFound({ entity: 'Service', id: id })
            )
        }
        const ancestors = yield* services.findAncestors(id)
        return {
            ...service,
            effectiveConfig: foldServiceChain(ancestors, service),
        }
    })
}

/** The project's service quota and resource defaults, as `/config/resource` stores them. */
type ProjectResourcePolicy = {
    maxServices: number
    defaultCpuLimit: string | null
    defaultMemoryLimit: string | null
}
/**
 * The `projects.settings` JSONB as the flat record every config surface writes.
 * The column's declared type only names the keys older code read, so the cast is
 * the read seam for the rest.
 */
function settingsRecord(settings: unknown): Record<string, unknown> | null {
    return settings !== null && typeof settings === 'object'
        ? (settings as Record<string, unknown>)
        : null
}

/**
 * PROJ-082: `maxServicesPerProject` and `defaultCpu/MemoryLimit` are FLAT keys
 * in the project's settings blob. An absent key means the platform default,
 * never "no limit"; a blank string is "not configured".
 *
 * `defaultStorageLimit` is deliberately not read here: no runner enforces a
 * storage quota, and PROJ-040 refuses a stored `resourceLimits.storage` for
 * exactly that reason — copying it would only manufacture dead data.
 */
function projectResourcePolicy(
    settings: Record<string, unknown> | null,
    entitlements: PlanEntitlements
): ProjectResourcePolicy {
    const text = (key: string): string | null => {
        const value = settings?.[key]
        return typeof value === 'string' && value.trim() !== '' ? value : null
    }
    const max = settings?.maxServicesPerProject
    return {
        maxServices: effectiveServiceLimit(
            entitlements,
            typeof max === 'number' ? max : null
        ),
        defaultCpuLimit: text('defaultCpuLimit'),
        defaultMemoryLimit: text('defaultMemoryLimit'),
    }
}

/** How many service rows a create request writes: the root plus every descendant. */
function countServiceTree(input: ServiceCreateInput): number {
    return (input.children ?? []).reduce(
        (total, child) => total + countServiceTree(child),
        1
    )
}

/** PROJ-082: a service that sets no limit inherits the project's default limit. */
function withProjectResourceDefaults(
    input: ServiceCreateInput,
    policy: ProjectResourcePolicy
): ServiceCreateInput {
    const limits = input.resourceLimits ?? {}
    const cpu = limits.cpu ?? policy.defaultCpuLimit ?? undefined
    const memory = limits.memory ?? policy.defaultMemoryLimit ?? undefined
    if (cpu === undefined && memory === undefined) {
        return input
    }
    return {
        ...input,
        resourceLimits: {
            ...limits,
            ...(cpu === undefined ? {} : { cpu }),
            ...(memory === undefined ? {} : { memory }),
        },
    }
}

/**
 * Recursively validate runtime-config constraints + fill default configs
 * for a service and its whole children tree before persisting.
 */
function resolveCreatePayload(
    input: ServiceCreateInput,
    policy: ProjectResourcePolicy,
    projectSettings: Record<string, unknown> | null
): Effect.Effect<ServiceCreateInput, Error, RuntimeConfigurationAccessor> {
    return Effect.gen(function* () {
        const configuration = yield* RuntimeConfigurationAccessor
        const requested = withProjectResourceDefaults(input, policy)

        const resolvedRuntimeConfiguration = yield* configurationRule(
            configuration.resolveStrict({
                scope: 'project',
                context: {
                    projectId: requested.projectId,
                    requestedProviderType: mapProviderType(
                        requested.providerId
                    ),
                    requestedRunnerType: mapRunnerType(requested.builderId),
                },
                // PROJ-082: the project's declared limits are both the ceiling and
                // the fallback the resolver applies to a service that sets none.
                project:
                    configuration.projectConfigFromSettings(projectSettings),
                service: configuration.serviceConfigFromRecord({
                    providerId: requested.providerId,
                    builderId: requested.builderId,
                    customDomains: requested.customDomains ?? null,
                    environmentVariables:
                        requested.environmentVariables ?? null,
                    resourceLimits: requested.resourceLimits
                        ? {
                              memory: requested.resourceLimits.memory ?? null,
                              cpu: requested.resourceLimits.cpu ?? null,
                          }
                        : null,
                }),
            })
        )

        if (
            !resolvedRuntimeConfiguration.effective.constraints.providerAllowed
        ) {
            return yield* Effect.fail(
                new ProjectInvalid({
                    reason: 'Configured provider is not allowed by runtime configuration',
                })
            )
        }

        if (!resolvedRuntimeConfiguration.effective.constraints.runnerAllowed) {
            return yield* Effect.fail(
                new ProjectInvalid({
                    reason: 'Configured runner is not allowed by runtime configuration',
                })
            )
        }

        // PROJ-082: a service may not request more than the project allows. The
        // resolver already marks it; refusing here makes it actionable at the
        // write, with the numbers the operator set.
        if (
            !resolvedRuntimeConfiguration.effective.constraints
                .resourcesWithinProjectLimits
        ) {
            const cpu = projectSettings?.defaultCpuLimit
            const memory = projectSettings?.defaultMemoryLimit
            const limits = [
                typeof cpu === 'string' ? `CPU ${cpu}` : null,
                typeof memory === 'string' ? `memory ${memory}` : null,
            ]
                .filter((limit): limit is string => limit !== null)
                .join(' / ')
            return yield* Effect.fail(
                new ProjectInvalid({
                    reason:
                        `Service "${requested.name}" exceeds the project resource limits` +
                        (limits === '' ? '' : ` (${limits})`) +
                        '. Lower its CPU/memory limits or raise the project default limits.',
                })
            )
        }

        const children = requested.children?.length
            ? yield* Effect.forEach(requested.children, (child) =>
                  resolveCreatePayload(child, policy, projectSettings)
              )
            : undefined

        return {
            ...requested,
            providerConfig:
                requested.providerConfig ??
                defaultProviderConfig(requested.providerId),
            builderConfig:
                requested.builderConfig ??
                defaultRunnerConfig(requested.builderId),
            children,
        }
    })
}

/** Restrict a service query to the caller's accessible projects (SQL, not a post-filter). */
function scopeServiceListToProjects(
    input: ServiceListInput,
    projectIds: readonly string[]
): ServiceListInput {
    return {
        ...input,
        filter: {
            ...input.filter,
            _and: [
                ...(input.filter?._and ?? []),
                {
                    projectId: {
                        operator: 'in' as const,
                        value: [...projectIds],
                    },
                },
            ],
        },
    }
}

/**
 * Every child row must stay in the root service's project.
 *
 * `parentId` on a child is overwritten by the insert (it is always its parent),
 * but `projectId` used to be taken from the request, so a child could be written
 * into a project the caller was never checked against.
 */
function assertChildrenInProject(
    input: ServiceCreateInput,
    projectId: string
): Effect.Effect<void, ProjectInvalid> {
    return Effect.gen(function* () {
        for (const child of input.children ?? []) {
            if (child.projectId !== projectId) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: 'A sub-service must belong to the same project as its parent',
                    })
                )
            }
            yield* assertChildrenInProject(child, projectId)
        }
    })
}

/** Is `candidateId` a descendant of `ancestorId`? (the materialized path IS the chain) */
function isDescendant(ancestorId: string, candidateId: string) {
    return Effect.gen(function* () {
        const services = yield* ServiceStore
        // `findAncestors` returns the whole chain from the materialized
        // `parentPath`, so this is one query instead of a walk up parent links.
        const ancestors = yield* services.findAncestors(candidateId)
        return ancestors.some((ancestor) => ancestor.id === ancestorId)
    })
}

/** One node of the sub-service dependency tree. */
type SubServiceDependencyNode = {
    serviceId: string
    serviceName: string
    serviceType: string
    dependencies: ServiceDependency[]
    children?: SubServiceDependencyNode[]
}

/** The project's edge rows, as `listDependencyEdges` returns them. */
type ServiceDependencyEdge = Effect.Success<
    ReturnType<ServiceStoreShape['listDependencyEdges']>
>[number]

/** A stored edge, shaped for the dependency-list contract. */
function toDependency(edge: ServiceDependencyEdge): ServiceDependency {
    return {
        id: edge.id,
        serviceId: edge.serviceId,
        dependsOnServiceId: edge.dependsOnServiceId,
        dependsOnService: {
            id: edge.dependsOnServiceId,
            name: edge.dependsOnName,
            type: edge.dependsOnType,
        },
        isRequired: edge.isRequired,
        targetConfig: edge.targetConfig,
        createdAt: edge.createdAt,
    }
}

/** Edges grouped by their CONSUMER, so the tree is built in one pass. */
function groupDependenciesByService(
    edges: readonly ServiceDependencyEdge[]
): Map<string, ServiceDependencyEdge[]> {
    const byService = new Map<string, ServiceDependencyEdge[]>()
    for (const edge of edges) {
        const list = byService.get(edge.serviceId) ?? []
        list.push(edge)
        byService.set(edge.serviceId, list)
    }
    return byService
}

/** Every descendant of a subtree node, root excluded, depth-first. */
function flattenSubtree(node: SubtreeNode): SubtreeNode[] {
    const descendants: SubtreeNode[] = []
    const walk = (current: SubtreeNode): void => {
        for (const child of current.children) {
            descendants.push(child)
            walk(child)
        }
    }
    walk(node)
    return descendants
}

/**
 * Namespace-aware dependency tree for the descendants below `root`.
 *
 * ONE subtree query + ONE project-edge query replace the per-node
 * `listChildren`/`getDependencies` walk that made a deep tree O(n) round trips.
 */
function buildSubServiceDependenciesTree(
    root: SubtreeNode,
    byService: ReadonlyMap<string, ServiceDependencyEdge[]>
): SubServiceDependencyNode[] {
    const build = (nodes: readonly SubtreeNode[]): SubServiceDependencyNode[] =>
        nodes.map((node) => {
            const children = build(node.children)
            return {
                serviceId: node.id,
                serviceName: node.name,
                serviceType: node.type,
                dependencies: (byService.get(node.id) ?? []).map(toDependency),
                ...(children.length > 0 ? { children } : {}),
            }
        })
    return build(root.children)
}

/**
 * Would adding `serviceId -> dependsOnServiceId` close a cycle?
 *
 * The whole project graph is already loaded (`listDependencyEdges`), so this is
 * one in-memory reachability walk instead of a `getDependencies` query per
 * visited node.
 */
function dependencyCreatesCycle(
    edges: readonly ServiceDependencyEdge[],
    serviceId: string,
    dependsOnServiceId: string
): boolean {
    if (serviceId === dependsOnServiceId) return true

    const adjacency = new Map<string, string[]>()
    for (const edge of edges) {
        const list = adjacency.get(edge.serviceId) ?? []
        list.push(edge.dependsOnServiceId)
        adjacency.set(edge.serviceId, list)
    }

    // Adding `serviceId -> target` closes a cycle iff `serviceId` is already
    // reachable from `target`.
    const queue = [dependsOnServiceId]
    const visited = new Set<string>()
    while (queue.length > 0) {
        const current = queue.shift()
        if (!current || visited.has(current)) continue
        if (current === serviceId) return true
        visited.add(current)
        for (const next of adjacency.get(current) ?? []) {
            if (!visited.has(next)) queue.push(next)
        }
    }
    return false
}

/** Narrow a core envelope to a service stream event, dropping unknown names. */
function toServiceStreamEvent(
    envelope: {
        eventName: string
        payload: unknown
    } | null
): ServiceStreamEvent | null {
    if (!envelope) return null

    switch (envelope.eventName) {
        case 'serviceCreated': {
            const payload = envelope.payload as {
                serviceId: string
                projectId: string
                name: string
                type: string
                isActive: boolean
                timestamp: string
            }
            return {
                type: 'serviceCreated',
                serviceId: payload.serviceId,
                projectId: payload.projectId,
                name: payload.name,
                serviceType: payload.type,
                isActive: payload.isActive,
                timestamp: toDate(payload.timestamp),
            }
        }
        case 'serviceUpdated': {
            const payload = envelope.payload as {
                serviceId: string
                projectId: string
                changedFields: string[]
                timestamp: string
            }
            return {
                type: 'serviceUpdated',
                serviceId: payload.serviceId,
                projectId: payload.projectId,
                changedFields: payload.changedFields,
                timestamp: toDate(payload.timestamp),
            }
        }
        case 'serviceDeleted': {
            const payload = envelope.payload as {
                serviceId: string
                projectId: string
                timestamp: string
            }
            return {
                type: 'serviceDeleted',
                serviceId: payload.serviceId,
                projectId: payload.projectId,
                timestamp: toDate(payload.timestamp),
            }
        }
        case 'serviceActivationChanged': {
            const payload = envelope.payload as {
                serviceId: string
                projectId: string
                isActive: boolean
                timestamp: string
            }
            return {
                type: 'serviceActivationChanged',
                serviceId: payload.serviceId,
                projectId: payload.projectId,
                isActive: payload.isActive,
                timestamp: toDate(payload.timestamp),
            }
        }
        case 'serviceDependencyAdded': {
            const payload = envelope.payload as {
                serviceId: string
                dependsOnServiceId: string
                isRequired: boolean
                timestamp: string
            }
            return {
                type: 'serviceDependencyAdded',
                serviceId: payload.serviceId,
                dependsOnServiceId: payload.dependsOnServiceId,
                isRequired: payload.isRequired,
                timestamp: toDate(payload.timestamp),
            }
        }
        case 'serviceDependencyRemoved': {
            const payload = envelope.payload as {
                serviceId: string
                dependencyId: string
                timestamp: string
            }
            return {
                type: 'serviceDependencyRemoved',
                serviceId: payload.serviceId,
                dependencyId: payload.dependencyId,
                timestamp: toDate(payload.timestamp),
            }
        }
        default:
            return null
    }
}

/**
 * Number the merged replay + live stream so consumers can order it.
 *
 * The counter is allocated inside `Stream.unwrap`: a Stream is a description, so a captured
 * `let sequence` would be shared by concurrent subscribers and one would advance the other's.
 */
function toSequencedStream<TEvent extends object, E>(input: {
    replay: Stream.Stream<TEvent, E>
    live: Stream.Stream<TEvent, E>
}): Stream.Stream<StreamEventWithMeta<TEvent>, E> {
    return Stream.unwrap(
        Effect.sync(() => {
            let sequence = 0
            const stamp = (replayed: boolean) => (event: TEvent) => {
                sequence += 1
                return {
                    ...event,
                    sequence,
                    replayed,
                    emittedAt: new Date(),
                }
            }

            return Stream.concat(
                input.replay.pipe(Stream.map(stamp(true))),
                input.live.pipe(Stream.map(stamp(false)))
            )
        })
    )
}

/** The stored services that match the query, replayed as `serviceCreated` events. */
function replayEvents(
    store: ServiceStoreShape,
    input: ServiceStreamQueryInput,
    visibleProjectIds: ReadonlySet<string> | null
): Effect.Effect<ServiceStreamEvent[], Error, DatabasePort> {
    return Effect.gen(function* () {
        const projectFilter = visibleProjectIds
            ? {
                  projectId: {
                      value: [...visibleProjectIds],
                      operator: 'in' as const,
                  },
              }
            : input.projectId
              ? {
                    projectId: {
                        value: input.projectId,
                        operator: 'eq' as const,
                    },
                }
              : {}

        const list = yield* store.list({
            limit: input.replayLimit,
            offset: 0,
            filter: {
                ...projectFilter,
                ...(input.serviceType
                    ? {
                          type: {
                              value: input.serviceType,
                              operator: 'eq' as const,
                          },
                      }
                    : {}),
                ...(input.fuzzy
                    ? {
                          name: {
                              value: input.fuzzy,
                              operator: 'ilike' as const,
                          },
                      }
                    : {}),
            },
            sortBy: 'updatedAt',
            sortDirection: 'desc',
        })

        let events = list.data
            .filter(
                (service) => !input.serviceId || service.id === input.serviceId
            )
            .filter(
                (service) =>
                    input.isActive === undefined ||
                    service.isActive === input.isActive
            )
            .map((service) => ({
                type: 'serviceCreated' as const,
                serviceId: service.id,
                projectId: service.projectId,
                name: service.name,
                serviceType: service.type,
                isActive: service.isActive,
                timestamp: toDate(service.updatedAt),
            }))

        if (input.eventTypes && input.eventTypes.length > 0) {
            const accepted = new Set(input.eventTypes)
            events = events.filter((event) => accepted.has(event.type))
        }

        return events.slice(0, input.replayLimit)
    })
}

function toDate(value: string | Date): Date {
    return value instanceof Date ? value : new Date(value)
}

/** Map a core namespace definition to the stream query input it describes. */
export function toStreamQueryInput(
    definition: {
        scope: 'global' | 'tenant' | 'project' | 'service' | 'deployment'
        scopeId: string | null
        filters: Record<string, unknown> | null
    },
    replay: boolean,
    replayLimit: number
): ServiceStreamQueryInput {
    const filters = definition.filters ?? {}
    const scopedServiceId =
        definition.scope === 'service'
            ? (definition.scopeId ?? undefined)
            : undefined
    const scopedProjectId =
        definition.scope === 'project'
            ? (definition.scopeId ?? undefined)
            : undefined

    return {
        serviceId:
            typeof filters.serviceId === 'string'
                ? filters.serviceId
                : scopedServiceId,
        projectId:
            typeof filters.projectId === 'string'
                ? filters.projectId
                : scopedProjectId,
        serviceType:
            typeof filters.serviceType === 'string'
                ? (filters.serviceType as ServiceStreamQueryInput['serviceType'])
                : undefined,
        isActive:
            typeof filters.isActive === 'boolean'
                ? filters.isActive
                : undefined,
        eventTypes: Array.isArray(filters.eventTypes)
            ? filters.eventTypes.filter(
                  (v): v is ServiceStreamEvent['type'] => typeof v === 'string'
              )
            : undefined,
        fuzzy: typeof filters.fuzzy === 'string' ? filters.fuzzy : undefined,
        replay,
        replayLimit,
    }
}

/**
 * Stamp the activity-feed row for a real user create/delete (D05 §g).
 *
 * Best-effort, like `comment_posted` in the comments service: the service
 * row (or its deletion) has already committed when this runs, so a recorder
 * failure is logged at WARN with kind + project and skipped — never allowed
 * to fail the operation the user asked for, and never swallowed silently.
 * The recorder is lifted with `Effect.serviceOption` (the `require-reads.ts`
 * precedent): `ServiceDomainModule` does not import `ActivityDomainModule`,
 * so the tag is not in this module's Effect context yet and a plain
 * `yield* ActivityRecorder` would defect after the row was written. Once
 * the module imports the activity module this records normally; until then
 * it warns and writes no row. Replay/sync paths never reach here — only
 * `createService`/`deleteService` call it, and `replayEvents` is read-only.
 */
function recordServiceActivity(input: {
    readonly kind: 'service_created' | 'service_deleted' | 'config_applied'
    readonly projectId: string
    readonly serviceId: string
    readonly serviceName: string
    readonly requesterId: string
}) {
    return Effect.gen(function* () {
        if (!input.projectId || !input.serviceId || !input.requesterId) {
            yield* Effect.logWarning(
                `${input.kind} activity skipped for service ${input.serviceId}: missing project, service or actor`
            )
            return
        }
        const recorder = yield* Effect.serviceOption(ActivityRecorder)
        if (Option.isNone(recorder)) {
            yield* Effect.logWarning(
                `${input.kind} activity for service ${input.serviceId} in project ${input.projectId} could not be recorded: activity recorder not available`
            )
            return
        }
        yield* recorder.value
            .record({
                projectId: input.projectId,
                actorId: input.requesterId,
                actorKind: 'user',
                kind: input.kind,
                resourceKind: 'service',
                resourceId: input.serviceId,
                resourceLabel: input.serviceName,
                href: `/services/${input.serviceId}`,
            })
            .pipe(
                Effect.catch((cause) =>
                    Effect.logWarning(
                        `${input.kind} activity for service ${input.serviceId} in project ${input.projectId} could not be recorded: ${String(cause)}`
                    )
                )
            )
    })
}

/** The service use cases, composed as Effects over the store. */
export class ServiceServiceImpl {
    listServices(
        input: ServiceListInput = {} as ServiceListInput,
        actor: Actor
    ) {
        return Effect.gen(function* () {
            const services = yield* ServiceStore
            if (isPlatformAdmin(actor.role)) {
                return yield* services.list(input)
            }
            const projects = yield* ProjectStore
            const projectIds = yield* projects.findAccessibleProjectIds(
                actor.userId
            )
            return yield* services.list(
                scopeServiceListToProjects(input, projectIds)
            )
        })
    }

    /**
     * One catalog page: identity plus ownership and dependency counts.
     *
     * The list narrowing (project scope) is the same as `listServices`; this method
     * only adds the batched facts, so a catalog page can never widen what its caller
     * may read.
     */
    catalogServices(input: ServiceCatalogQuery, actor: Actor) {
        return Effect.gen({ self: this }, function* () {
            const limit = input.limit
            const offset = input.offset
            const serviceIds = input.serviceIds
            const filter: NonNullable<ServiceListInput['filter']> = {}
            if (input.projectId !== undefined) {
                filter.projectId = {
                    operator: 'eq',
                    value: input.projectId,
                }
            }
            if (serviceIds.length > 0) {
                filter.id = { operator: 'in', value: serviceIds }
            }
            const page = yield* this.listServices(
                {
                    limit,
                    offset,
                    ...(Object.keys(filter).length === 0 ? {} : { filter }),
                },
                actor
            )
            const ids = page.data.map((service) => service.id)
            const services = yield* ServiceStore
            const facts = yield* services.catalogFacts(ids)
            const items = page.data.map((service) => {
                const fact = facts.get(service.id) ?? {
                    owner: null,
                    declared: 0,
                    required: 0,
                }
                return {
                    id: service.id,
                    projectId: service.projectId,
                    groupId: service.groupId ?? null,
                    name: service.name,
                    description: service.description ?? null,
                    type: service.type,
                    providerId: service.providerId,
                    port: service.port ?? null,
                    active: service.isActive,
                    updatedAt: new Date(service.updatedAt).toISOString(),
                    owner: fact.owner,
                    dependencies: {
                        declared: fact.declared,
                        required: fact.required,
                    },
                }
            })
            return { items, total: page.meta.total }
        })
    }

    getServiceById(id: string, requesterId: string) {
        return Effect.gen(function* () {
            // Reading a service means reading its config (env vars included), so
            // the project membership check happens before the row is returned.
            yield* assertServiceAccess(id, requesterId, 'read')
            return yield* loadServiceWithConfig(id)
        })
    }

    createService(input: ServiceCreateInput, requesterId: string) {
        return Effect.gen(function* () {
            const services = yield* ServiceStore
            const events = yield* ServiceEventService

            yield* assertProjectAccess(input.projectId, requesterId, 'deploy')

            // PROJ-082 / C07: the project's service quota is checked BEFORE anything
            // is written. The plan's `services` entitlement and the project's own
            // `maxServicesPerProject` are both ceilings, so the lower one wins;
            // `maxServicesPerProject` counts sub-services too, and the request's
            // whole tree is what will be inserted.
            const projectSettings = settingsRecord(
                yield* services.getProjectSettings(input.projectId)
            )
            const plan =
                (yield* services.getProjectPlan(input.projectId)) ??
                projectPlanById('free')
            const policy = projectResourcePolicy(
                projectSettings,
                plan.entitlements
            )
            const existingCount = yield* services.countByProject(
                input.projectId
            )
            const incoming = countServiceTree(input)
            if (existingCount + incoming > policy.maxServices) {
                const violation = checkServiceCreation({
                    planId: plan.id,
                    entitlements: plan.entitlements,
                    used: existingCount,
                    requested: incoming,
                })
                if (violation !== null) {
                    return yield* Effect.fail(
                        new ProjectEntitlementExceeded(violation)
                    )
                }
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason:
                            `Project service quota reached: ${String(existingCount)} of ` +
                            `${String(policy.maxServices)} services already exist and this ` +
                            `request creates ${String(incoming)}. Delete a service or raise ` +
                            `"Max services per project" in the project's resource settings.`,
                    })
                )
            }

            // A service created under a parent must be parented INSIDE the
            // project the caller was just checked against; `parentId` is not a
            // way into another project's tree.
            if (input.parentId) {
                const parent = yield* services.findById(input.parentId)
                if (!parent) {
                    return yield* Effect.fail(
                        new ResourceNotFound({
                            entity: 'Service',
                            id: input.parentId,
                        })
                    )
                }
                if (parent.projectId !== input.projectId) {
                    return yield* Effect.fail(
                        new ProjectInvalid({
                            reason: 'A sub-service must belong to the same project as its parent',
                        })
                    )
                }
            }
            yield* assertChildrenInProject(input, input.projectId)

            // PROJ-049: a service is addressed by name (deploy hook, manifest,
            // CLI), so the name is unique inside its project. The unique index
            // is the race-proof half; this read is what makes the ordinary
            // duplicate a readable 409.
            const duplicate = yield* services.findByNameInProject(
                input.projectId,
                input.name
            )
            if (duplicate) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: `A service named "${input.name}" already exists in this project`,
                    })
                )
            }

            // PROJ-040: whatever the client persists is what deploy will read.
            // The contract's refinement cannot run on a `.partial()` update
            // input, so the write path validates here. Server-filled defaults
            // are exempt: `null`-ish means "not configured yet", deploy refuses
            // with an actionable message instead.
            const configIssues = serviceConfigIssues({
                providerId: input.providerId,
                providerConfig: input.providerConfig,
                builderId: input.builderId,
                builderConfig: input.builderConfig,
                processes: input.processes ?? null,
                portMappings: input.portMappings ?? null,
                sidecars: input.sidecars ?? null,
                configFiles: input.configFiles ?? null,
                patches: input.patches,
                children: input.children ?? [],
            })
            if (configIssues.length > 0) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: describeServiceConfigIssues(configIssues),
                    })
                )
            }
            // PROJ-040: do not store a field no consumer reads.
            const refusedFields = refusedServiceConfigFields({
                resourceLimits: input.resourceLimits,
                traefikConfig: input.traefikConfig,
                children: input.children,
            })
            if (refusedFields.length > 0) {
                return yield* Effect.fail(
                    new ProjectInvalid({ reason: refusedFields.join(' | ') })
                )
            }

            // Resolve runtime config constraints for the root service, apply the
            // project's resource defaults (PROJ-082), and fill default
            // provider/runner configs when not provided. Children are resolved
            // recursively — each sub-service is a REAL service row.
            const createPayload = yield* resolveCreatePayload(
                input,
                policy,
                projectSettings
            )

            const created = yield* services.create(createPayload, requesterId)
            yield* events.emitEffect(
                'serviceCreated',
                { projectId: created.projectId },
                {
                    serviceId: created.id,
                    projectId: created.projectId,
                    name: created.name,
                    type: created.type,
                    isActive: created.isActive,
                    timestamp: new Date().toISOString(),
                }
            )
            // One feed row per successful create call, matching the single
            // `serviceCreated` emit above (children inserted by the same call
            // ride the root's emit, so they ride its feed row too).
            yield* recordServiceActivity({
                kind: 'service_created',
                projectId: created.projectId,
                serviceId: created.id,
                serviceName: created.name,
                requesterId,
            })
            yield* recordConfigRevision('service', created.id, requesterId)
            return created
        })
    }

    updateService(
        id: string,
        input: Omit<ServiceUpdateInput, 'id'>,
        requesterId: string,
        origin: WriteOrigin = 'ui'
    ) {
        return Effect.gen(function* () {
            const services = yield* ServiceStore
            const events = yield* ServiceEventService
            const configuration = yield* RuntimeConfigurationAccessor

            const existing = yield* assertServiceAccess(
                id,
                requesterId,
                'deploy'
            )
            yield* assertServiceWritable(existing, origin)

            // PROJ-049: a rename must not take a name another service in the
            // same project already owns. Keeping its own name is not a conflict.
            if (input.name !== undefined && input.name !== existing.name) {
                const duplicate = yield* services.findByNameInProject(
                    existing.projectId,
                    input.name
                )
                if (duplicate && duplicate !== existing.id) {
                    return yield* Effect.fail(
                        new ProjectConflict({
                            reason: `A service named "${input.name}" already exists in this project`,
                        })
                    )
                }
            }

            // PROJ-041: a provider/runner id nothing executes must not be (re)written.
            // Checked on the incoming id only, so an untouched legacy row stays
            // editable; the deploy plan refuses the same values with the same reason.
            const executorIssue =
                (input.providerId !== undefined
                    ? providerExecutorIssues(input.providerId)
                    : null) ??
                (input.builderId !== undefined
                    ? builderExecutorIssues(input.builderId)
                    : null)
            if (executorIssue) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: describeServiceConfigIssues([executorIssue]),
                    })
                )
            }

            // PROJ-040: persist only a config that matches the provider/runner
            // deploy will read. Checked whenever the pair is touched, including a
            // provider switch that leaves the old config in place.
            if (
                input.providerId !== undefined ||
                input.providerConfig !== undefined
            ) {
                const issue = providerConfigIssues(
                    input.providerId ?? existing.providerId,
                    input.providerConfig !== undefined
                        ? input.providerConfig
                        : existing.providerConfig
                )
                if (issue) {
                    return yield* Effect.fail(
                        new ProjectInvalid({
                            reason: describeServiceConfigIssues([issue]),
                        })
                    )
                }
            }
            if (
                input.builderId !== undefined ||
                input.builderConfig !== undefined
            ) {
                const issue = builderConfigIssues(
                    input.builderId ?? existing.builderId,
                    input.builderConfig !== undefined
                        ? input.builderConfig
                        : existing.builderConfig
                )
                if (issue) {
                    return yield* Effect.fail(
                        new ProjectInvalid({
                            reason: describeServiceConfigIssues([issue]),
                        })
                    )
                }
            }
            // PROJ-040: refuse a new value for a field deploy never reads; an
            // unchanged echo of the stored value keeps a legacy form saveable.
            if (
                input.resourceLimits !== undefined ||
                input.traefikConfig !== undefined
            ) {
                const refusedFields = refusedServiceConfigFields(input, {
                    resourceLimits: existing.resourceLimits,
                    traefikConfig: existing.traefikConfig,
                })
                if (refusedFields.length > 0) {
                    return yield* Effect.fail(
                        new ProjectInvalid({
                            reason: refusedFields.join(' | '),
                        })
                    )
                }
            }

            // PROJ-048: process names/ports are unique and a declared process
            // list has exactly one primary — enforced with the stored values when
            // only one of the two lists is patched.
            if (
                input.processes !== undefined ||
                input.portMappings !== undefined
            ) {
                const issues = topologyIssues({
                    processes:
                        input.processes !== undefined
                            ? input.processes
                            : existing.processes,
                    portMappings:
                        input.portMappings !== undefined
                            ? input.portMappings
                            : existing.portMappings,
                })
                if (issues.length > 0) {
                    return yield* Effect.fail(
                        new ProjectInvalid({
                            reason: describeServiceConfigIssues(issues),
                        })
                    )
                }
            }

            // FEAT-046: the overlay is re-validated on every write that names it,
            // so a service can never store more than the deploy applier accepts.
            if (input.patches !== undefined) {
                const patchIssue = patchConfigIssues(input.patches)
                if (patchIssue !== null) {
                    return yield* Effect.fail(
                        new ProjectInvalid({
                            reason: `${patchIssue.field} is invalid (${patchIssue.issues.join('; ')})`,
                        })
                    )
                }
            }

            // POD: the stored list is validated whenever a pod list or the
            // runner changes, so a pod cannot be saved on a single-container
            // runner (or a compose pod be switched away from it).
            if (
                input.sidecars !== undefined ||
                input.configFiles !== undefined ||
                input.builderId !== undefined
            ) {
                const issues = podConfigIssues({
                    builderId: input.builderId ?? existing.builderId,
                    sidecars:
                        input.sidecars !== undefined
                            ? input.sidecars
                            : existing.sidecars,
                    configFiles:
                        input.configFiles !== undefined
                            ? input.configFiles
                            : existing.configFiles,
                })
                if (issues.length > 0) {
                    return yield* Effect.fail(
                        new ProjectInvalid({
                            reason: describeServiceConfigIssues(issues),
                        })
                    )
                }
            }

            // Reparenting: a service cannot be moved under itself or under one of
            // its own descendants (would create a cycle in the hierarchy).
            if (
                input.parentId !== undefined &&
                input.parentId !== null &&
                input.parentId !== existing.parentId
            ) {
                if (input.parentId === id) {
                    return yield* Effect.fail(
                        new ProjectInvalid({
                            reason: 'A service cannot be its own parent',
                        })
                    )
                }
                const descendant = yield* isDescendant(id, input.parentId)
                if (descendant) {
                    return yield* Effect.fail(
                        new ProjectInvalid({
                            reason: 'A service cannot be moved under one of its own children',
                        })
                    )
                }
                // Moving across projects is forbidden — children stay in the parent's project.
                const newParent = yield* loadServiceWithConfig(input.parentId)
                if (newParent.projectId !== existing.projectId) {
                    return yield* Effect.fail(
                        new ProjectInvalid({
                            reason: 'A sub-service must belong to the same project as its parent',
                        })
                    )
                }
            }

            const resolvedRuntimeConfiguration = yield* configurationRule(
                configuration.resolveStrict({
                    scope: 'service',
                    context: {
                        projectId: existing.projectId,
                        serviceId: existing.id,
                        requestedProviderType: input.providerId
                            ? mapProviderType(input.providerId)
                            : undefined,
                        requestedRunnerType: input.builderId
                            ? mapRunnerType(input.builderId)
                            : undefined,
                    },
                    service: configuration.serviceConfigFromRecord({
                        providerId: input.providerId ?? existing.providerId,
                        builderId: input.builderId ?? existing.builderId,
                        customDomains:
                            input.customDomains ?? existing.customDomains,
                        environmentVariables:
                            input.environmentVariables ??
                            existing.environmentVariables,
                        resourceLimits: input.resourceLimits
                            ? {
                                  memory: input.resourceLimits.memory ?? null,
                                  cpu: input.resourceLimits.cpu ?? null,
                              }
                            : (existing.resourceLimits as {
                                  memory?: string | null
                                  cpu?: string | null
                              } | null),
                    }),
                })
            )

            if (
                !resolvedRuntimeConfiguration.effective.constraints
                    .providerAllowed
            ) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: 'Configured provider is not allowed by runtime configuration',
                    })
                )
            }

            if (
                !resolvedRuntimeConfiguration.effective.constraints
                    .runnerAllowed
            ) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: 'Configured runner is not allowed by runtime configuration',
                    })
                )
            }

            const updated = yield* services.update(id, input, requesterId)
            if (!updated) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Service', id: id })
                )
            }

            const changedFields = Object.keys(input).filter(
                (key) => input[key as keyof typeof input] !== undefined
            )
            yield* events.emitEffect(
                'serviceUpdated',
                { serviceId: id },
                {
                    serviceId: id,
                    projectId: updated.projectId,
                    changedFields,
                    timestamp: new Date().toISOString(),
                }
            )
            yield* recordConfigRevision('service', id, requesterId)
            return updated
        })
    }

    /** List the direct children (sub-services) of a service, with effective config. */
    listChildren(serviceId: string, requesterId: string) {
        return Effect.gen(function* () {
            const services = yield* ServiceStore

            const service = yield* assertServiceAccess(
                serviceId,
                requesterId,
                'read'
            )
            const children = yield* services.listChildren(service.id)
            const ancestors = yield* services.findAncestors(service.id)
            // Each child inherits the parent's (already resolved) effective config,
            // then applies its own overrides.
            const parentEffective = foldServiceChain(ancestors, service)
            return {
                children: children.map((child) => ({
                    ...child,
                    effectiveConfig: mergeServiceConfig(parentEffective, child),
                })),
            }
        })
    }

    /**
     * Get the whole descendant subtree as a nested tree. Every node carries its
     * resolved `effectiveConfig` (ancestors' config folded down, node's own
     * overrides applied).
     */
    getSubtree(serviceId: string, requesterId: string) {
        return Effect.gen(function* () {
            const services = yield* ServiceStore

            yield* assertServiceAccess(serviceId, requesterId, 'read')
            const subtree = yield* services.findWithSubtree(serviceId)
            if (!subtree) {
                return null
            }

            // Ancestors ABOVE the root are not part of the subtree — fetch them
            // separately, then fold down the tree with a memo cache.
            const rootAncestors = yield* services.findAncestors(serviceId)
            const byId = new Map<string, SubtreeNode>()
            const collect = (node: SubtreeNode): void => {
                byId.set(node.id, node)
                node.children.forEach(collect)
            }
            collect(subtree)

            const cache = new Map<string, ServiceEffectiveConfig>()
            const resolveNode = (node: SubtreeNode): ServiceEffectiveConfig => {
                const cached = cache.get(node.id)
                if (cached) {
                    return cached
                }
                let inherited = emptyEffectiveConfig()
                const parent = node.parentId
                    ? byId.get(node.parentId)
                    : undefined
                if (parent) {
                    inherited = resolveNode(parent)
                } else {
                    // Node's parent is outside the subtree (or null) → fold the
                    // ancestors fetched above the root.
                    for (const ancestor of rootAncestors) {
                        inherited = mergeServiceConfig(inherited, ancestor)
                    }
                }
                const effective = mergeServiceConfig(inherited, node)
                cache.set(node.id, effective)
                return effective
            }

            // Build a fresh, fully-typed tree where every node (including nested
            // children) carries its resolved `effectiveConfig`. This recursive
            // node type matches `serviceSubtreeNodeSchema` in the contract (each
            // level requires `effectiveConfig`), unlike `ServiceWithEffectiveConfig`
            // whose `children` are plain `Service[]`.
            type TypedSubtreeNode = Omit<
                ServiceWithEffectiveConfig,
                'children'
            > & {
                children?: TypedSubtreeNode[]
            }
            const toTyped = (node: SubtreeNode): TypedSubtreeNode => {
                const { children, ...rest } = node
                return {
                    ...rest,
                    effectiveConfig: resolveNode(node),
                    children:
                        children.length > 0 ? children.map(toTyped) : undefined,
                }
            }

            return toTyped(subtree)
        })
    }

    deleteService(id: string, requesterId: string) {
        return Effect.gen(function* () {
            const services = yield* ServiceStore
            const events = yield* ServiceEventService

            const existing = yield* assertServiceAccess(
                id,
                requesterId,
                'admin'
            )
            yield* assertServiceRemovable(existing)

            // PROJ-091 gating: deleting a service that another service marks as a
            // REQUIRED dependency would leave that cascade unbuildable. The gate
            // covers the WHOLE subtree this delete cascades: a child's required
            // dependents break when the parent goes, and the implicit
            // `child -> parent` edge is NOT a blocker (both rows are deleted).
            const subtree = yield* services.findWithSubtree(id)
            const descendants = subtree ? flattenSubtree(subtree) : []
            const deletedIds = new Set([
                existing.id,
                ...descendants.map((node) => node.id),
            ])
            const edges = yield* services.listDependencyEdges(
                existing.projectId
            )
            const blockers = edges.filter(
                (edge) =>
                    edge.isRequired &&
                    deletedIds.has(edge.dependsOnServiceId) &&
                    !deletedIds.has(edge.serviceId)
            )
            if (blockers.length > 0) {
                const names = [
                    ...new Set(
                        blockers.map(
                            (edge) => edge.serviceName || edge.serviceId
                        )
                    ),
                ]
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: `Service is a required dependency of ${names
                            .map((name) => `'${name}'`)
                            .join(
                                ', '
                            )}; remove or make those dependencies optional first`,
                    })
                )
            }

            // The rows the cascade removes are not the only thing the service owns: its
            // provisioned DNS records live in the provider's zone and nothing names them
            // once the row is gone. Release them first; an orphan is reported, not dropped.
            const orphans = yield* Effect.forEach(
                deletedIds,
                (serviceId) => releaseServiceDnsRecords(serviceId),
                { concurrency: 1 }
            ).pipe(Effect.map((groups) => groups.flat()))
            if (orphans.length > 0) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: orphanedRecordReason(orphans),
                    })
                )
            }

            yield* services.delete(id)

            // One event per row the cascade removed, so the runtime teardown
            // consumer accounts for the descendants too. The feed row rides
            // the same per-row loop: one `service_deleted` per service the
            // cascade actually deleted, exactly like the emits.
            for (const deleted of [
                { id: existing.id, name: existing.name },
                ...descendants,
            ]) {
                const deletedId = deleted.id
                const deletedName = deleted.name
                yield* events.emitEffect(
                    'serviceDeleted',
                    { serviceId: deletedId },
                    {
                        serviceId: deletedId,
                        projectId: existing.projectId,
                        timestamp: new Date().toISOString(),
                    }
                )
                yield* recordServiceActivity({
                    kind: 'service_deleted',
                    projectId: existing.projectId,
                    serviceId: deletedId,
                    serviceName: deletedName,
                    requesterId,
                })
            }
        })
    }

    toggleActive(
        id: string,
        isActive: boolean,
        requesterId: string,
        origin: WriteOrigin = 'ui'
    ) {
        return Effect.gen(function* () {
            const services = yield* ServiceStore
            const events = yield* ServiceEventService

            const existing = yield* assertServiceAccess(
                id,
                requesterId,
                'deploy'
            )
            yield* assertServiceWritable(existing, origin)
            const updated = yield* services.toggleActive(id, isActive)
            if (!updated) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Service', id: id })
                )
            }

            yield* events.emitEffect(
                'serviceActivationChanged',
                { serviceId: id },
                {
                    serviceId: id,
                    projectId: updated.projectId,
                    isActive: updated.isActive,
                    timestamp: new Date().toISOString(),
                }
            )
            return updated
        })
    }

    /**
     * DEPLOY-081: create the service's deploy hook, or ROTATE it.
     *
     * Rotation is the same operation on purpose: there is no "keep the old one valid"
     * window, because a leaked token is the only reason to call this. The raw token is
     * returned exactly once, here; only its hash is stored.
     */
    createDeployHook(serviceId: string, requesterId: string) {
        return Effect.gen(function* () {
            const services = yield* ServiceStore
            // The same level a service UPDATE needs: a hook token grants exactly the
            // power to deploy this service, and the operator who edits its config
            // already holds that.
            const existing = yield* assertServiceAccess(
                serviceId,
                requesterId,
                'deploy'
            )
            yield* assertServiceWritable(existing, 'ui')

            const token = generateDeployHookToken()
            const written = yield* services.setDeployHook(
                serviceId,
                hashDeployHookToken(token),
                deployHookTokenDisplayPrefix(token)
            )
            if (!written) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Service', id: serviceId })
                )
            }
            // The audit trail for the secret itself: who (re)issued it, never the value.
            yield* Effect.logInfo(
                `deploy hook ${existing.deployHookRotatedAt === null ? 'created' : 'rotated'} for service ${serviceId} by ${requesterId}`
            )
            return {
                enabled: true,
                prefix: written.deployHookTokenPrefix,
                rotatedAt: written.deployHookRotatedAt,
                token,
            }
        })
    }

    /** Whether a hook is configured. Answers from the store, never from the read model. */
    getDeployHookStatus(serviceId: string, requesterId: string) {
        return Effect.gen(function* () {
            const services = yield* ServiceStore
            yield* assertServiceAccess(serviceId, requesterId, 'read')
            const hook = yield* services.findDeployHook(serviceId)
            if (!hook) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Service', id: serviceId })
                )
            }
            return hook
        })
    }

    /** Revoke: clears the stored hash, so every token issued for this service stops working. */
    revokeDeployHook(serviceId: string, requesterId: string) {
        return Effect.gen(function* () {
            const services = yield* ServiceStore
            yield* assertServiceAccess(serviceId, requesterId, 'deploy')
            const cleared = yield* services.clearDeployHook(serviceId)
            if (!cleared) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Service', id: serviceId })
                )
            }
            yield* Effect.logInfo(
                `deploy hook revoked for service ${serviceId} by ${requesterId}`
            )
            return { enabled: false, prefix: null, rotatedAt: null }
        })
    }

    /**
     * Namespace-aware dependency view. A service "is a namespace for
     * everything below it": the response contains the service's OWN dependency
     * edges PLUS a `subServices` tree — one node per sub-service, each with its
     * own dependencies (and recursively its own sub-services).
     */
    getDependencies(serviceId: string, requesterId: string) {
        return Effect.gen(function* () {
            const services = yield* ServiceStore

            const service = yield* assertServiceAccess(
                serviceId,
                requesterId,
                'read'
            )
            // Two queries for the whole tree: the persisted subtree (materialized
            // path) and the project's edges. The old version walked
            // child-by-child and issued `getDependencies` per node.
            const subtree = yield* services.findWithSubtree(service.id)
            const byService = groupDependenciesByService(
                yield* services.listDependencyEdges(service.projectId)
            )
            return {
                dependencies: (byService.get(service.id) ?? []).map(
                    toDependency
                ),
                subServices: subtree
                    ? buildSubServiceDependenciesTree(subtree, byService)
                    : [],
            }
        })
    }

    /**
     * DRY-RUN preview topology — resolve how a preview of this service WOULD
     * link its dependencies (new instances, reused staging, mocks). Does NOT
     * deploy; the lifecycle engine consumes the same config later.
     */
    resolvePreviewTopology(
        serviceId: string,
        requesterId: string,
        input: {
            /** Free-form: project environments are not a fixed enum. */
            environment: string
            pullRequestNumber?: number
            branch?: string
        }
    ) {
        return Effect.gen(function* () {
            const topology = yield* PreviewTopologyService

            const service = yield* assertServiceAccess(
                serviceId,
                requesterId,
                'read'
            )
            return yield* topology.resolve(service.id, {
                environment: input.environment,
                pullRequestNumber: input.pullRequestNumber,
                branch: input.branch,
            })
        })
    }

    addDependency(
        serviceId: string,
        dependsOnServiceId: string,
        isRequired: boolean,
        targetConfig: ServiceDependencyTargetConfig | undefined,
        requesterId: string,
        origin: WriteOrigin = 'ui'
    ) {
        return Effect.gen(function* () {
            const services = yield* ServiceStore
            const events = yield* ServiceEventService

            if (serviceId === dependsOnServiceId) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: 'A service cannot depend on itself',
                    })
                )
            }

            const service = yield* assertServiceAccess(
                serviceId,
                requesterId,
                'deploy'
            )
            yield* assertServiceWritable(service, origin)
            const dependsOnService =
                yield* loadServiceWithConfig(dependsOnServiceId)

            if (service.projectId !== dependsOnService.projectId) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: 'Service dependencies must reference services in the same project',
                    })
                )
            }

            const exists = yield* services.dependencyExists(
                serviceId,
                dependsOnServiceId
            )
            if (exists) {
                return yield* Effect.fail(
                    new ProjectConflict({ reason: 'Dependency already exists' })
                )
            }

            const introducesCycle = dependencyCreatesCycle(
                yield* services.listDependencyEdges(service.projectId),
                serviceId,
                dependsOnServiceId
            )
            if (introducesCycle) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: 'Dependency introduces a cycle in the service graph',
                    })
                )
            }

            const created = yield* services.addDependency(
                serviceId,
                dependsOnServiceId,
                isRequired,
                targetConfig ?? defaultServiceDependencyTargetConfig
            )
            yield* events.emitEffect(
                'serviceDependencyAdded',
                { serviceId },
                {
                    serviceId,
                    projectId: service.projectId,
                    dependsOnServiceId,
                    isRequired,
                    timestamp: new Date().toISOString(),
                }
            )
            return created
        })
    }

    /**
     * PROJ-164: edit an edge. The policy is validated by the contract before it
     * reaches here; the same cycle rule applies when requiredness changes because
     * `isRequired` decides whether a cascade is gated on the target.
     */
    updateDependency(
        serviceId: string,
        dependencyId: string,
        patch: {
            isRequired?: boolean
            targetConfig?: ServiceDependencyTargetConfig
        },
        requesterId: string,
        origin: WriteOrigin = 'ui'
    ) {
        return Effect.gen(function* () {
            const services = yield* ServiceStore
            const events = yield* ServiceEventService

            const service = yield* assertServiceAccess(
                serviceId,
                requesterId,
                'deploy'
            )
            yield* assertServiceWritable(service, origin)
            const updated = yield* services.updateDependency(
                dependencyId,
                serviceId,
                patch
            )
            if (!updated) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'ServiceDependency',
                        id: dependencyId,
                    })
                )
            }

            yield* events.emitEffect(
                'serviceDependencyAdded',
                { serviceId },
                {
                    serviceId,
                    projectId: service.projectId,
                    dependsOnServiceId: updated.dependsOnServiceId,
                    isRequired: updated.isRequired,
                    timestamp: new Date().toISOString(),
                }
            )
            return updated
        })
    }

    /**
     * PROJ-091 + PROJ-164: the stored graph as deploy consumes it — dependency
     * order, waves, required/optional split, gating on required targets, and the
     * per-edge target policy (deploy vs reuse vs link-only).
     */
    getDependencyGraph(serviceId: string, requesterId: string) {
        return Effect.gen(function* () {
            const services = yield* ServiceStore

            const service = yield* assertServiceAccess(
                serviceId,
                requesterId,
                'read'
            )
            const edges = yield* services.listDependencyEdges(service.projectId)
            return resolveDependencyGraph({
                serviceId: service.id,
                edges,
            })
        })
    }

    /**
     * PROJ-100 confirmation + PROJ-044 volume lifecycle: what deleting this
     * service destroys (project-owned facts only) and whether a required
     * dependent blocks it.
     */
    getDeletionImpact(serviceId: string, requesterId: string) {
        return Effect.gen(function* () {
            const services = yield* ServiceStore

            const service = yield* assertServiceAccess(
                serviceId,
                requesterId,
                'admin'
            )
            // The delete cascades the whole subtree, so report every descendant
            // (not only direct children) and count dependents that point INTO
            // the subtree from outside it. A `child -> parent` edge is inside the
            // deletion and must not read as a blocker.
            const subtree = yield* services.findWithSubtree(service.id)
            const descendants = subtree ? flattenSubtree(subtree) : []
            const deletedIds = new Set([
                service.id,
                ...descendants.map((node) => node.id),
            ])
            const edges = yield* services.listDependencyEdges(service.projectId)
            const byDependent = new Map<
                string,
                { serviceId: string; name: string; isRequired: boolean }
            >()
            for (const edge of edges) {
                if (
                    !deletedIds.has(edge.dependsOnServiceId) ||
                    deletedIds.has(edge.serviceId)
                ) {
                    continue
                }
                const existing = byDependent.get(edge.serviceId)
                if (existing) {
                    existing.isRequired ||= edge.isRequired
                } else {
                    byDependent.set(edge.serviceId, {
                        serviceId: edge.serviceId,
                        name: edge.serviceName || edge.serviceId,
                        isRequired: edge.isRequired,
                    })
                }
            }
            const dependents = [...byDependent.values()]

            return {
                serviceId: service.id,
                projectId: service.projectId,
                name: service.name,
                children: descendants.map((child) => ({
                    id: child.id,
                    name: child.name,
                })),
                dependents,
                requiredDependents: dependents
                    .filter((dependent) => dependent.isRequired)
                    .map((dependent) => dependent.serviceId),
                volumes: planVolumeLifecycle(
                    resolveSavedServiceVolumes(
                        service.builderConfig,
                        service.id
                    ),
                    'teardown',
                    { deleteVolumes: true }
                ).map(({ volume, action }) => ({
                    ...volume,
                    deletable: action === 'delete',
                })),
            }
        })
    }

    removeDependency(
        serviceId: string,
        dependencyId: string,
        requesterId: string,
        origin: WriteOrigin = 'ui'
    ) {
        return Effect.gen(function* () {
            const services = yield* ServiceStore
            const events = yield* ServiceEventService

            const service = yield* assertServiceAccess(
                serviceId,
                requesterId,
                'deploy'
            )
            yield* assertServiceWritable(service, origin)
            yield* services.removeDependency(dependencyId, serviceId)

            yield* events.emitEffect(
                'serviceDependencyRemoved',
                { serviceId },
                {
                    serviceId,
                    projectId: service.projectId,
                    dependencyId,
                    timestamp: new Date().toISOString(),
                }
            )
        })
    }

    /** The event stream: an Effect that builds the Stream, so a request context provides its services. */
    streamQueryEvents(input: ServiceStreamQueryInput, actor?: Actor) {
        return Effect.gen(function* () {
            const store = yield* ServiceStore
            const serviceEvents = yield* ServiceEventService
            const coreEventSync = yield* CoreEventSync
            const database = yield* DatabasePort

            let visible: ReadonlySet<string> | null = null
            if (actor) {
                // Naming a service/project in the query IS a read of it.
                if (input.serviceId) {
                    yield* assertServiceAccess(
                        input.serviceId,
                        actor.userId,
                        'read'
                    )
                }
                if (input.projectId) {
                    yield* assertProjectAccess(
                        input.projectId,
                        actor.userId,
                        'read'
                    )
                }
                if (!isPlatformAdmin(actor.role)) {
                    const projects = yield* ProjectStore
                    visible = new Set(
                        yield* projects.findAccessibleProjectIds(actor.userId)
                    )
                }
            }

            let query = coreEventSync.selectMany({
                // The port exposes the emitter surface; `selectMany` needs the
                // concrete service object for its type-level contract map. They are
                // the same Nest instance (`useExisting`), so the cast is identity.
                service: serviceEvents as unknown as ServiceEventServiceImpl,
                selections: [
                    { eventName: 'serviceCreated' },
                    { eventName: 'serviceUpdated' },
                    { eventName: 'serviceDeleted' },
                    { eventName: 'serviceActivationChanged' },
                    { eventName: 'serviceDependencyAdded' },
                    { eventName: 'serviceDependencyRemoved' },
                ] as const,
            })

            if (input.eventTypes && input.eventTypes.length > 0) {
                const accepted = new Set(input.eventTypes)
                query = query.whereEventName((eventName) =>
                    accepted.has(eventName)
                )
            }

            if (input.serviceId) {
                query = query.wherePayload((payload) => {
                    const value = payload as { serviceId?: string }
                    return value.serviceId === input.serviceId
                })
            }

            if (input.projectId) {
                query = query.wherePayload((payload) => {
                    const value = payload as { projectId?: string }
                    return value.projectId === input.projectId
                })
            }

            if (input.serviceType) {
                query = query.wherePayload((payload) => {
                    const value = payload as { type?: string }
                    return value.type === input.serviceType
                })
            }

            if (input.isActive !== undefined) {
                query = query.wherePayload((payload) => {
                    const value = payload as { isActive?: boolean }
                    return value.isActive === input.isActive
                })
            }

            if (input.fuzzy) {
                query = query.whereFuzzy(input.fuzzy)
            }

            if (visible !== null) {
                const allowed = visible
                query = query.wherePayload((payload) => {
                    const value = payload as { projectId?: string }
                    return (
                        typeof value.projectId === 'string' &&
                        allowed.has(value.projectId)
                    )
                })
            }

            const live = query.execute().pipe(
                Stream.map((row) => toServiceStreamEvent(row.service)),
                Stream.filter(
                    (event): event is ServiceStreamEvent => event !== null
                )
            )

            const replay = input.replay
                ? Stream.unwrap(
                      Effect.map(
                          replayEvents(store, input, visible).pipe(
                              Effect.provideService(DatabasePort, database)
                          ),
                          (events) => Stream.fromIterable(events)
                      )
                  )
                : Stream.empty

            return toSequencedStream({ replay, live }).pipe(Stream.orDie)
        })
    }

    /**
     * The same stream, shaped for the core event bus.
     *
     * Registered at boot by `ServiceEventAdapter`: the bus speaks
     * `{ eventName, payload }` envelopes and never sees a domain event.
     */
    streamCoreAdapter(
        definition: {
            scope: 'global' | 'tenant' | 'project' | 'service' | 'deployment'
            scopeId: string | null
            filters: Record<string, unknown> | null
        },
        replay: boolean,
        replayLimit: number
    ) {
        return Effect.map(
            this.streamQueryEvents(
                toStreamQueryInput(definition, replay, replayLimit)
            ),
            (source) =>
                source.pipe(
                    Stream.map((event) => ({
                        eventName: event.type,
                        payload: event,
                        replayed: event.replayed,
                        emittedAt: event.emittedAt.toISOString(),
                    }))
                )
        )
    }
    /** H07: tenant/access-scoped page of server-persisted drafts. */
    listDrafts(query: ServiceDraftListQuery, actor: Actor) {
        return Effect.gen(function* () {
            const services = yield* ServiceStore
            if (query.projectId !== undefined && !isPlatformAdmin(actor.role)) {
                yield* assertProjectAccess(
                    query.projectId,
                    actor.userId,
                    'read'
                )
            }
            if (isPlatformAdmin(actor.role)) {
                const page = yield* services.listDrafts(query)
                return { items: page.data, total: page.total }
            }
            const projects = yield* ProjectStore
            const accessible = yield* projects.findAccessibleProjectIds(
                actor.userId
            )
            const projectIds =
                query.projectId === undefined
                    ? accessible
                    : accessible.includes(query.projectId)
                      ? [query.projectId]
                      : []
            const page = yield* services.listDrafts({ ...query, projectIds })
            return { items: page.data, total: page.total }
        })
    }

    /**
     * H07: update a persisted draft at an expected revision. Active rows are
     * refused; the revision guard is in the repository UPDATE itself.
     */
    updateDraft(
        draftId: string,
        input: ServiceDraftUpdateInput,
        requesterId: string
    ) {
        return Effect.gen(function* () {
            const services = yield* ServiceStore
            const events = yield* ServiceEventService
            const existing = yield* assertServiceAccess(
                draftId,
                requesterId,
                'deploy'
            )
            yield* assertServiceWritable(existing, 'ui')
            if (existing.state !== 'draft') {
                return yield* Effect.fail(
                    draftConflictError({
                        draftId,
                        currentRevision: existing.revision,
                        reason: 'service is not a draft',
                    })
                )
            }
            if (existing.revision !== input.expectedRevision) {
                return yield* Effect.fail(
                    draftConflictError({
                        draftId,
                        currentRevision: existing.revision,
                        reason: 'revision is stale',
                    })
                )
            }
            if (
                input.setup !== undefined &&
                input.setup !== null &&
                !serviceDraftSetupSchema.safeParse(input.setup).success
            ) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: 'draft setup is invalid',
                    })
                )
            }
            if (input.name !== undefined && input.name !== existing.name) {
                const duplicate = yield* services.findByNameInProject(
                    existing.projectId,
                    input.name
                )
                if (duplicate && duplicate !== existing.id) {
                    return yield* Effect.fail(
                        new ProjectConflict({
                            reason: `A service named "${input.name}" already exists in this project`,
                        })
                    )
                }
            }
            const { expectedRevision: _expectedRevision, ...patch } = input
            if (
                patch.resourceLimits !== undefined ||
                patch.traefikConfig !== undefined
            ) {
                const refused = refusedServiceConfigFields(patch, {
                    resourceLimits: existing.resourceLimits,
                    traefikConfig: existing.traefikConfig,
                })
                if (refused.length > 0) {
                    return yield* Effect.fail(
                        new ProjectInvalid({
                            reason: refused.join(' | '),
                        })
                    )
                }
            }
            const providerId = patch.providerId ?? existing.providerId
            const builderId = patch.builderId ?? existing.builderId
            const issues = serviceConfigIssues({
                providerId,
                providerConfig:
                    patch.providerConfig !== undefined
                        ? patch.providerConfig
                        : existing.providerConfig,
                builderId,
                builderConfig:
                    patch.builderConfig !== undefined
                        ? patch.builderConfig
                        : existing.builderConfig,
                processes:
                    patch.processes !== undefined
                        ? patch.processes
                        : existing.processes,
                portMappings:
                    patch.portMappings !== undefined
                        ? patch.portMappings
                        : existing.portMappings,
                sidecars:
                    patch.sidecars !== undefined
                        ? patch.sidecars
                        : existing.sidecars,
                configFiles:
                    patch.configFiles !== undefined
                        ? patch.configFiles
                        : existing.configFiles,
                patches:
                    patch.patches !== undefined
                        ? patch.patches
                        : existing.patches,
            })
            if (issues.length > 0) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: describeServiceConfigIssues(issues),
                    })
                )
            }
            const updated = yield* services.updateDraft(
                draftId,
                patch,
                input.expectedRevision,
                requesterId
            )
            if (!updated) {
                const latest = yield* services.findById(draftId)
                if (!latest) {
                    return yield* Effect.fail(
                        new ResourceNotFound({ entity: 'Service', id: draftId })
                    )
                }
                return yield* Effect.fail(
                    draftConflictError({
                        draftId,
                        currentRevision: latest.revision,
                        reason:
                            latest.state === 'draft'
                                ? 'revision is stale'
                                : 'service is not a draft',
                    })
                )
            }
            yield* events.emitEffect(
                'serviceUpdated',
                { serviceId: draftId },
                {
                    serviceId: draftId,
                    projectId: updated.projectId,
                    changedFields: Object.keys(patch).filter(
                        (key) => patch[key as keyof typeof patch] !== undefined
                    ),
                    timestamp: new Date().toISOString(),
                }
            )
            yield* recordConfigRevision('service', draftId, requesterId)
            return updated
        })
    }

    /**
     * H07: publish a ready draft atomically. Refuses non-empty unmet blockers
     * with typed DRAFT_NOT_READY and config/source problems with ProjectInvalid;
     * the state transition is guarded by expectedRevision in the database.
     */
    publishDraft(
        draftId: string,
        expectedRevision: number,
        requesterId: string
    ) {
        return Effect.gen(function* () {
            const services = yield* ServiceStore
            const events = yield* ServiceEventService
            const existing = yield* assertServiceAccess(
                draftId,
                requesterId,
                'deploy'
            )
            yield* assertServiceWritable(existing, 'ui')
            if (existing.state !== 'draft') {
                return yield* Effect.fail(
                    draftConflictError({
                        draftId,
                        currentRevision: existing.revision,
                        reason: 'service is not a draft',
                    })
                )
            }
            if (existing.revision !== expectedRevision) {
                return yield* Effect.fail(
                    draftConflictError({
                        draftId,
                        currentRevision: existing.revision,
                        reason: 'revision is stale',
                    })
                )
            }
            const setup = existing.setup ?? null
            const unmet = setup?.unmet ?? []
            if (unmet.length > 0) {
                return yield* Effect.fail(
                    draftNotReadyError({
                        draftId,
                        unmet,
                        reason: `draft still has unmet requirements: ${unmet.join(', ')}`,
                    })
                )
            }
            const issues = serviceConfigIssues({
                providerId: existing.providerId,
                providerConfig: existing.providerConfig,
                builderId: existing.builderId,
                builderConfig: existing.builderConfig,
                processes: existing.processes,
                portMappings: existing.portMappings,
                sidecars: existing.sidecars,
                configFiles: existing.configFiles,
                patches: existing.patches,
            })
            if (issues.length > 0) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: describeServiceConfigIssues(issues),
                    })
                )
            }
            const intent = setup?.intent
            if (intent?.kind === 'service' && intent.source === 'git') {
                const sourceUrl = (
                    existing.providerConfig as Record<string, unknown> | null
                )?.sourceUrl
                if (typeof sourceUrl !== 'string' || sourceUrl.trim() === '') {
                    return yield* Effect.fail(
                        new ProjectInvalid({
                            reason: 'A git service needs a repository URL before it can be published',
                        })
                    )
                }
            }
            if (intent?.kind === 'service' && intent.source === 'image') {
                const image = (
                    existing.providerConfig as Record<string, unknown> | null
                )?.image
                if (typeof image !== 'string' || image.trim() === '') {
                    return yield* Effect.fail(
                        new ProjectInvalid({
                            reason: 'An image service needs a container image before it can be published',
                        })
                    )
                }
            }
            const outcome = yield* services.publishDraft(
                draftId,
                expectedRevision
            )
            if (outcome.kind === 'not_found') {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Service', id: draftId })
                )
            }
            if (outcome.kind === 'conflict') {
                return yield* Effect.fail(
                    draftConflictError({
                        draftId,
                        currentRevision: outcome.currentRevision,
                        reason: outcome.reason,
                    })
                )
            }
            yield* events.emitEffect(
                'serviceUpdated',
                { serviceId: draftId },
                {
                    serviceId: draftId,
                    projectId: outcome.row.projectId,
                    changedFields: ['state'],
                    timestamp: new Date().toISOString(),
                }
            )
            yield* recordConfigRevision('service', draftId, requesterId)
            yield* recordServiceActivity({
                kind: 'config_applied',
                projectId: outcome.row.projectId,
                serviceId: draftId,
                serviceName: outcome.row.name,
                requesterId,
            })
            return outcome.row
        })
    }

    /** H07: discard a draft at an expected revision; active rows are refused. */
    discardDraft(
        draftId: string,
        expectedRevision: number,
        requesterId: string
    ) {
        return Effect.gen(function* () {
            const services = yield* ServiceStore
            const events = yield* ServiceEventService
            const existing = yield* assertServiceAccess(
                draftId,
                requesterId,
                'deploy'
            )
            yield* assertServiceWritable(existing, 'ui')
            if (existing.state !== 'draft') {
                return yield* Effect.fail(
                    draftConflictError({
                        draftId,
                        currentRevision: existing.revision,
                        reason: 'service is not a draft',
                    })
                )
            }
            if (existing.revision !== expectedRevision) {
                return yield* Effect.fail(
                    draftConflictError({
                        draftId,
                        currentRevision: existing.revision,
                        reason: 'revision is stale',
                    })
                )
            }
            const outcome = yield* services.discardDraft(
                draftId,
                expectedRevision
            )
            if (outcome.kind === 'not_found') {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Service', id: draftId })
                )
            }
            if (outcome.kind === 'conflict') {
                return yield* Effect.fail(
                    draftConflictError({
                        draftId,
                        currentRevision: outcome.currentRevision,
                        reason: outcome.reason,
                    })
                )
            }
            yield* events.emitEffect(
                'serviceDeleted',
                { serviceId: draftId },
                {
                    serviceId: draftId,
                    projectId: existing.projectId,
                    timestamp: new Date().toISOString(),
                }
            )
            yield* recordServiceActivity({
                kind: 'service_deleted',
                projectId: existing.projectId,
                serviceId: draftId,
                serviceName: existing.name,
                requesterId,
            })
            return { success: true }
        })
    }

    /** H07: migrate a legacy active row + browser draft into a persisted draft. */
    adoptLegacyDraft(input: ServiceDraftAdoptLegacyBody, requesterId: string) {
        return Effect.gen(function* () {
            const services = yield* ServiceStore
            const events = yield* ServiceEventService
            const existing = yield* assertServiceAccess(
                input.serviceId,
                requesterId,
                'deploy'
            )
            yield* assertServiceWritable(existing, 'ui')
            if (existing.state === 'draft') {
                return yield* Effect.fail(
                    draftConflictError({
                        draftId: input.serviceId,
                        currentRevision: existing.revision,
                        reason: 'service is already a draft',
                    })
                )
            }
            if (existing.revision !== input.expectedRevision) {
                return yield* Effect.fail(
                    draftConflictError({
                        draftId: input.serviceId,
                        currentRevision: existing.revision,
                        reason: 'revision is stale',
                    })
                )
            }
            const parsedSetup = serviceDraftSetupSchema.safeParse(input.setup)
            if (!parsedSetup.success) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: 'legacy draft setup is invalid',
                    })
                )
            }
            const outcome = yield* services.adoptLegacyDraft(
                input.serviceId,
                input.expectedRevision,
                parsedSetup.data
            )
            if (outcome.kind === 'not_found') {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Service',
                        id: input.serviceId,
                    })
                )
            }
            if (outcome.kind === 'conflict') {
                return yield* Effect.fail(
                    draftConflictError({
                        draftId: input.serviceId,
                        currentRevision: outcome.currentRevision,
                        reason: outcome.reason,
                    })
                )
            }
            yield* events.emitEffect(
                'serviceUpdated',
                { serviceId: input.serviceId },
                {
                    serviceId: input.serviceId,
                    projectId: outcome.row.projectId,
                    changedFields: ['state', 'setup'],
                    timestamp: new Date().toISOString(),
                }
            )
            yield* recordConfigRevision('service', input.serviceId, requesterId)
            return outcome.row
        })
    }
}

/** The service's public surface is exactly the implementation's methods. */
export type ServiceServiceShape = ServiceServiceImpl

/** Effect key = NestJS token. */
export class ServiceService extends Context.Service<
    ServiceService,
    ServiceServiceShape
>()('project/ServiceService') {
    /** Resolves the requirements the methods name when the layer is built. */
    static readonly live: ServiceServiceShape = new ServiceServiceImpl()
}
