import { Context, Effect, Stream } from 'effect'

import type {
    ServiceProviderType,
    ServiceRunnerType,
} from '@deployer/contracts-common'
import type {
    ServiceEffectiveConfig,
    ServiceWithEffectiveConfig,
} from '@deployer/contracts-entities'
import type { ServiceCreateInput } from '@deployer/project-contracts/modules/service/crud/create'
import type { ServiceUpdateInput } from '@deployer/project-contracts/modules/service/crud/update'
import type { ServiceDependencyTargetConfig } from '@deployer/project-contracts/modules/service/dependencies/shared'
import { defaultServiceDependencyTargetConfig } from '@deployer/project-contracts/modules/service/dependencies/shared'
import type { ServiceListInput } from '@deployer/project-contracts/modules/service/list'
import type {
    ServiceStreamEvent,
    ServiceStreamQueryInput,
} from '@deployer/project-contracts/modules/service/streams/query'
import type {
    ConfigurationProviderType,
    ConfigurationRunnerType,
} from '@deployer/shared/core/modules/configuration/schemas/runtime-configuration.schema'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'

import {
    FILE_MANAGED_REMOVAL_REFUSAL,
    FILE_MANAGED_SERVICE_REFUSAL,
    isFileManagedServiceMetadata,
} from '@/modules/project/domain/managed'
import {
    projectRules,
    type ProjectAccess,
} from '@/modules/project/domain/project.entity'
import {
    ResourceNotFound,
    ProjectConflict,
    ProjectInvalid,
} from '@/modules/project/domain/project.errors'
import { configurationRule } from '@/modules/project/project-effects'
import { ProjectStore } from '@/modules/project/repositories/project.repository'

import { DatabasePort } from '@project/core/database/database.port'
import { CoreEventSync } from '@project/core/ports/core-event-sync.port'
import { RuntimeConfigurationAccessor } from '@project/core/ports/runtime-configuration-accessor.port'
import { type Actor, isPlatformAdmin } from '@project/core/utils/actor.utils'

import {
    ServiceStore,
    type ServiceStoreShape,
} from '../repositories/service.repository'

import { PreviewTopologyService } from './preview-topology.service'
import {
    defaultProviderConfig,
    defaultRunnerConfig,
} from './service-config-defaults'
import {
    describeServiceConfigIssues,
    builderConfigIssues,
    providerConfigIssues,
    serviceConfigIssues,
} from './service-config-validation'
import {
    requiredDependents,
    resolveDependencyGraph,
} from './service-dependency-graph'
import {
    emptyEffectiveConfig,
    foldServiceChain,
    mergeServiceConfig,
} from './service-effective-config'
import {
    ServiceEventService,
    type ServiceEventServiceImpl,
} from './service-event.service'
import { resolveServiceVolumes } from './service-volumes'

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
    if (providerId === 'bitbucket') return 'git'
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
        return yield* accessService.assertProjectAccess(
            projectId,
            requesterId,
            projectRules.rolesFor(access)
        )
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

/**
 * Recursively validate runtime-config constraints + fill default configs
 * for a service and its whole children tree before persisting.
 */
function resolveCreatePayload(
    input: ServiceCreateInput
): Effect.Effect<ServiceCreateInput, Error, RuntimeConfigurationAccessor> {
    return Effect.gen(function* () {
        const configuration = yield* RuntimeConfigurationAccessor

        const resolvedRuntimeConfiguration = yield* configurationRule(
            configuration.resolveStrict({
                scope: 'project',
                context: {
                    projectId: input.projectId,
                    requestedProviderType: mapProviderType(input.providerId),
                    requestedRunnerType: mapRunnerType(input.builderId),
                },
                project: {},
                service: configuration.serviceConfigFromRecord({
                    providerId: input.providerId,
                    builderId: input.builderId,
                    customDomains: input.customDomains ?? null,
                    environmentVariables: input.environmentVariables ?? null,
                    resourceLimits: input.resourceLimits
                        ? {
                              memory: input.resourceLimits.memory ?? null,
                              cpu: input.resourceLimits.cpu ?? null,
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

        const children = input.children?.length
            ? yield* Effect.forEach(input.children, (child) =>
                  resolveCreatePayload(child)
              )
            : undefined

        return {
            ...input,
            providerConfig:
                input.providerConfig ?? defaultProviderConfig(input.providerId),
            builderConfig:
                input.builderConfig ?? defaultRunnerConfig(input.builderId),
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

/** Namespace-aware dependency tree for the sub-services below `parentId`. */
function buildSubServiceDependenciesTree(
    parentId: string
): Effect.Effect<
    SubServiceDependencyNode[],
    Error,
    ServiceStore | DatabasePort
> {
    return Effect.gen(function* () {
        const services = yield* ServiceStore
        const children = yield* services.listChildren(parentId)
        const nodes: SubServiceDependencyNode[] = []
        for (const child of children) {
            const dependencies = yield* services.getDependencies(child.id)
            const grandchildren = yield* buildSubServiceDependenciesTree(
                child.id
            )
            nodes.push({
                serviceId: child.id,
                serviceName: child.name,
                serviceType: child.type,
                dependencies,
                ...(grandchildren.length > 0
                    ? { children: grandchildren }
                    : {}),
            })
        }
        return nodes
    })
}

function wouldIntroduceDependencyCycle(
    serviceId: string,
    dependsOnServiceId: string
) {
    return Effect.gen(function* () {
        const services = yield* ServiceStore
        const queue: string[] = [dependsOnServiceId]
        const visited = new Set<string>()

        while (queue.length > 0) {
            const currentServiceId = queue.shift()
            if (!currentServiceId || visited.has(currentServiceId)) {
                continue
            }

            if (currentServiceId === serviceId) {
                return true
            }

            visited.add(currentServiceId)

            const dependencies =
                yield* services.getDependencies(currentServiceId)
            for (const dependency of dependencies) {
                const downstreamServiceId = dependency.dependsOnServiceId
                if (
                    typeof downstreamServiceId === 'string' &&
                    downstreamServiceId.length > 0 &&
                    !visited.has(downstreamServiceId)
                ) {
                    queue.push(downstreamServiceId)
                }
            }
        }

        return false
    })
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
                children: input.children ?? [],
            })
            if (configIssues.length > 0) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: describeServiceConfigIssues(configIssues),
                    })
                )
            }

            // Resolve runtime config constraints for the root service, and fill
            // default provider/runner configs when not provided. Children are
            // resolved recursively — each sub-service is a REAL service row.
            const createPayload = yield* resolveCreatePayload(input)

            const created = yield* services.create(createPayload)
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

            const updated = yield* services.update(id, input)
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
            // REQUIRED dependency would leave that cascade unbuildable. Refuse
            // with names; optional dependents cascade away as before.
            const edges = yield* services.listDependencyEdges(
                existing.projectId
            )
            const blockers = requiredDependents(id, edges)
            if (blockers.length > 0) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: `Service is a required dependency of ${blockers
                            .map(
                                (edge) =>
                                    `'${edge.serviceName || edge.serviceId}'`
                            )
                            .join(
                                ', '
                            )}; remove or make those dependencies optional first`,
                    })
                )
            }

            yield* services.delete(id)

            yield* events.emitEffect(
                'serviceDeleted',
                { serviceId: id },
                {
                    serviceId: id,
                    projectId: existing.projectId,
                    timestamp: new Date().toISOString(),
                }
            )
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
     * Namespace-aware dependency view. A service "is a namespace for
     * everything below it": the response contains the service's OWN dependency
     * edges PLUS a `subServices` tree — one node per sub-service, each with its
     * own dependencies (and recursively its own sub-services).
     */
    getDependencies(serviceId: string, requesterId: string) {
        return Effect.gen(function* () {
            const services = yield* ServiceStore

            yield* assertServiceAccess(serviceId, requesterId, 'read')
            const dependencies = yield* services.getDependencies(serviceId)
            const subServices =
                yield* buildSubServiceDependenciesTree(serviceId)
            return { dependencies, subServices }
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
            environment: 'production' | 'staging' | 'preview' | 'development'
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

            const introducesCycle = yield* wouldIntroduceDependencyCycle(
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
            const children = yield* services.listChildren(service.id)
            const edges = yield* services.listDependencyEdges(service.projectId)
            const dependents = edges
                .filter((edge) => edge.dependsOnServiceId === service.id)
                .map((edge) => ({
                    serviceId: edge.serviceId,
                    name: edge.serviceName,
                    isRequired: edge.isRequired,
                }))

            return {
                serviceId: service.id,
                projectId: service.projectId,
                name: service.name,
                children: children.map((child) => ({
                    id: child.id,
                    name: child.name,
                })),
                dependents,
                requiredDependents: dependents
                    .filter((dependent) => dependent.isRequired)
                    .map((dependent) => dependent.serviceId),
                volumes: resolveServiceVolumes(
                    service.builderConfig &&
                        'volumeMounts' in service.builderConfig
                        ? service.builderConfig.volumeMounts
                        : [],
                    service.id
                ),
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
