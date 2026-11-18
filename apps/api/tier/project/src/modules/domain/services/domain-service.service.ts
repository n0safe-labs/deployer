import { Context, Effect } from 'effect'

import { DomainAdapter } from '@deployer/shared/core/modules/domain/adapters/domain.adapter'
import {
    DomainNotVerifiedError,
    InvalidBasePathFormatError,
    InvalidSubdomainFormatError,
    ProjectDomainNotFoundError,
    ServiceDomainMappingDeletionError,
    ServiceDomainMappingNotFoundError,
    ServiceDomainMappingUpdateError,
    ServiceMappingMismatchError,
    ServiceProjectMismatchError,
    SetPrimaryDomainError,
    SubdomainConflictError,
    SubdomainNotAllowedError,
} from '@deployer/shared/core/modules/domain/errors/index'
import { ProjectDomainRepository } from '@deployer/shared/core/modules/domain/repositories/project-domain.repository'
import { ServiceDomainMappingRepository } from '@deployer/shared/core/modules/domain/repositories/service-domain-mapping.repository'
import {
    DomainConflictService,
    validateBasePath,
    validateSubdomain,
} from '@deployer/shared/core/modules/domain/services/domain-conflict.service'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'

import { ProjectConflict } from '@/modules/project/domain/project.errors'
import { toFailure, refuse } from '@/modules/project/project-effects'
import {
    orphanedRecordReason,
    releaseServiceDnsRecords,
} from '@/modules/service/services/service-network.service'

import { resyncServiceRoutes } from './resync-domain-routes'

export type CheckSubdomainInput = {
    readonly projectDomainId: string
    readonly subdomain: string | null
    readonly basePath: string | null
    readonly excludeServiceId?: string
}

export type AddServiceDomainInput = {
    readonly serviceId: string
    readonly projectDomainId: string
    readonly subdomain: string | null
    readonly basePath: string | null
    readonly isPrimary: boolean
    readonly sslEnabled: boolean
    readonly sslProvider: 'letsencrypt' | 'custom' | 'none'
}

export type UpdateServiceDomainInput = {
    readonly mappingId: string
    readonly subdomain?: string | null
    readonly basePath?: string | null
    readonly isPrimary?: boolean
    readonly sslEnabled?: boolean
    readonly sslProvider?: 'letsencrypt' | 'custom' | 'none'
}

/** Shared access rule: only owner or maintainer may manage this project's domains. */
function assertAccess(projectId: string, requesterId: string) {
    return Effect.gen(function* () {
        const access = yield* ProjectAccessService
        yield* access.assertProjectAccess(
            projectId,
            requesterId,
            ['owner', 'maintainer'],
            'You do not have permission to manage domains for this project'
        )
    })
}

/**
 * The rules a mapping's target must satisfy before availability is even asked: format, then the
 * project domain's allow-list. `null` when the pair is acceptable.
 *
 * Pure, because add and update must apply exactly the same rule. The allow-list is only a
 * restriction when the owner actually set one: `[]` (the contract default) and `*` both mean
 * "any subdomain", which is what the domain dialog renders.
 */
function checkMappingTarget(
    allowedSubdomains: readonly string[],
    subdomain: string | null,
    basePath: string | null
):
    | InvalidSubdomainFormatError
    | InvalidBasePathFormatError
    | SubdomainNotAllowedError
    | null {
    if (subdomain !== null) {
        const format = validateSubdomain(subdomain)
        if (!format.valid)
            return new InvalidSubdomainFormatError({
                subdomain,
                reason: format.error,
            })
        if (
            allowedSubdomains.length > 0 &&
            !allowedSubdomains.includes('*') &&
            !allowedSubdomains.includes(subdomain)
        )
            return new SubdomainNotAllowedError({
                subdomain,
                allowedSubdomains,
            })
    }
    if (basePath !== null) {
        const format = validateBasePath(basePath)
        if (!format.valid)
            return new InvalidBasePathFormatError({
                basePath,
                reason: format.error,
            })
    }
    return null
}

/** The service-domain mapping use cases, composed as Effects. */
export class DomainServiceServiceImpl {
    /**
     * One primary mapping per service; same reason as the project domain's flag — nothing in the
     * database enforces it, and routing picks the first row that claims it.
     *
     * `keepId` is null when the new mapping does not exist yet (add): every other primary is cleared.
     */
    private clearOtherPrimaries(serviceId: string, keepId: string | null) {
        return Effect.gen(function* () {
            const mappings = yield* ServiceDomainMappingRepository
            const others = (yield* refuse(
                mappings.findByServiceId(serviceId)
            )).filter((row) => row.id !== keepId && row.isPrimary)
            yield* Effect.forEach(others, (row) =>
                refuse(mappings.update(row.id, { isPrimary: false }))
            )
        })
    }

    checkSubdomainAvailability(input: CheckSubdomainInput) {
        return Effect.gen(function* () {
            const conflicts = yield* DomainConflictService
            return yield* refuse(
                conflicts.checkSubdomainAvailability(
                    input.projectDomainId,
                    input.subdomain,
                    input.basePath,
                    input.excludeServiceId
                )
            )
        })
    }

    listServiceDomains(input: { readonly serviceId: string }) {
        return Effect.gen(function* () {
            const mappings = yield* ServiceDomainMappingRepository
            const domains = yield* ProjectDomainRepository

            const rows = yield* refuse(
                mappings.findByServiceIdWithUrls(input.serviceId)
            )

            return yield* Effect.all(
                rows.map((mapping) =>
                    Effect.gen(function* () {
                        const projectDomain = yield* refuse(
                            domains.findById(mapping.projectDomainId)
                        )
                        if (!projectDomain) {
                            return yield* Effect.fail(
                                toFailure(
                                    new ProjectDomainNotFoundError({
                                        identifier: mapping.projectDomainId,
                                    })
                                )
                            )
                        }

                        return {
                            ...DomainAdapter.toServiceDomainMappingWithUrl(
                                mapping,
                                mapping.fullUrl
                            ),
                            domain: projectDomain.domain,
                        }
                    })
                )
            )
        })
    }

    addServiceDomain(input: AddServiceDomainInput, requesterId: string) {
        return Effect.gen({ self: this }, function* () {
            const mappings = yield* ServiceDomainMappingRepository
            const domains = yield* ProjectDomainRepository
            const conflicts = yield* DomainConflictService

            const projectDomain = yield* refuse(
                domains.findById(input.projectDomainId)
            )
            if (!projectDomain) {
                return yield* Effect.fail(
                    toFailure(
                        new ProjectDomainNotFoundError({
                            identifier: input.projectDomainId,
                        })
                    )
                )
            }

            yield* assertAccess(projectDomain.projectId, requesterId)

            if (projectDomain.verificationStatus !== 'verified') {
                return yield* Effect.fail(
                    toFailure(
                        new DomainNotVerifiedError({
                            domain: projectDomain.domain,
                        })
                    )
                )
            }

            const ownsService = yield* refuse(
                mappings.serviceBelongsToProject(
                    input.serviceId,
                    projectDomain.projectId
                )
            )
            if (!ownsService) {
                return yield* Effect.fail(
                    toFailure(
                        new ServiceProjectMismatchError({
                            serviceId: input.serviceId,
                            projectId: projectDomain.projectId,
                        })
                    )
                )
            }

            // The format and the owner's allow-list are checked before availability: an invalid or
            // disallowed name is refused for what it IS, not reported as "already in use".
            const targetProblem = checkMappingTarget(
                projectDomain.allowedSubdomains,
                input.subdomain,
                input.basePath
            )
            if (targetProblem !== null)
                return yield* Effect.fail(toFailure(targetProblem))

            const availability = yield* refuse(
                conflicts.checkSubdomainAvailability(
                    input.projectDomainId,
                    input.subdomain,
                    input.basePath
                )
            )

            if (!availability.available) {
                const taken = availability.conflicts.map(
                    (conflict) =>
                        `${conflict.subdomain ?? 'root'}.domain${conflict.basePath ?? '/'} (${conflict.serviceName})`
                )
                return yield* Effect.fail(
                    toFailure(
                        new SubdomainConflictError({
                            subdomain: input.subdomain,
                            basePath: input.basePath,
                            conflicts: taken,
                            availableBasePaths:
                                availability.suggestions.availableBasePaths,
                        })
                    )
                )
            }

            // Before the insert: a failure to clear leaves the service with no primary (routing falls
            // back to its first mapping), never with two.
            if (input.isPrimary)
                yield* this.clearOtherPrimaries(input.serviceId, null)

            const mapping = yield* refuse(
                mappings.create({
                    serviceId: input.serviceId,
                    projectDomainId: input.projectDomainId,
                    subdomain: input.subdomain,
                    basePath: input.basePath,
                    isPrimary: input.isPrimary,
                    sslEnabled: input.sslEnabled,
                    sslProvider: input.sslProvider,
                })
            )

            const fullUrl = yield* refuse(mappings.getFullUrl(mapping.id))
            if (!fullUrl) {
                return yield* Effect.fail(
                    toFailure(
                        new ServiceDomainMappingNotFoundError({
                            identifier: mapping.id,
                        })
                    )
                )
            }

            const sharedMappings = yield* refuse(
                mappings.findBySubdomain(input.projectDomainId, input.subdomain)
            )

            const warning =
                sharedMappings.length > 1
                    ? {
                          message: `This subdomain is shared with ${String(sharedMappings.length - 1)} other service(s)`,
                          sharedWith: sharedMappings
                              .filter((shared) => shared.id !== mapping.id)
                              .slice(0, 5)
                              .map((shared) => ({
                                  serviceName: shared.serviceId,
                                  fullUrl,
                              })),
                      }
                    : undefined

            // The mapping is written: make the ingress agree now, not on the next deployment.
            yield* resyncServiceRoutes(mapping.serviceId, projectDomain.domain)

            return {
                mapping: {
                    ...DomainAdapter.toServiceDomainMappingWithUrl(
                        mapping,
                        fullUrl
                    ),
                    domain: projectDomain.domain,
                },
                fullUrl,
                warning,
            }
        })
    }

    updateServiceDomain(input: UpdateServiceDomainInput, requesterId: string) {
        return Effect.gen({ self: this }, function* () {
            const mappings = yield* ServiceDomainMappingRepository
            const domains = yield* ProjectDomainRepository
            const conflicts = yield* DomainConflictService

            const mapping = yield* refuse(mappings.findById(input.mappingId))
            if (!mapping) {
                return yield* Effect.fail(
                    toFailure(
                        new ServiceDomainMappingNotFoundError({
                            identifier: input.mappingId,
                        })
                    )
                )
            }

            const projectDomain = yield* refuse(
                domains.findById(mapping.projectDomainId)
            )
            if (!projectDomain) {
                return yield* Effect.fail(
                    toFailure(
                        new ProjectDomainNotFoundError({
                            identifier: mapping.projectDomainId,
                        })
                    )
                )
            }

            yield* assertAccess(projectDomain.projectId, requesterId)

            const subdomain =
                input.subdomain !== undefined
                    ? input.subdomain
                    : mapping.subdomain
            const basePath =
                input.basePath !== undefined ? input.basePath : mapping.basePath

            if (input.subdomain !== undefined || input.basePath !== undefined) {
                const targetProblem = checkMappingTarget(
                    projectDomain.allowedSubdomains,
                    subdomain,
                    basePath
                )
                if (targetProblem !== null)
                    return yield* Effect.fail(toFailure(targetProblem))

                const availability = yield* refuse(
                    conflicts.checkSubdomainAvailability(
                        mapping.projectDomainId,
                        subdomain,
                        basePath,
                        // The mapping's own service is not a conflict with itself: without this,
                        // re-saving a mapping (or only toggling SSL) would refuse its own URL.
                        mapping.serviceId
                    )
                )

                if (!availability.available) {
                    const taken = availability.conflicts.map(
                        (conflict) =>
                            `${conflict.subdomain ?? 'root'}.domain${conflict.basePath ?? '/'} (${conflict.serviceName})`
                    )
                    return yield* Effect.fail(
                        toFailure(
                            new SubdomainConflictError({
                                subdomain,
                                basePath,
                                conflicts: taken,
                                availableBasePaths:
                                    availability.suggestions.availableBasePaths,
                            })
                        )
                    )
                }
            }

            if (input.isPrimary === true)
                yield* this.clearOtherPrimaries(
                    mapping.serviceId,
                    mapping.id
                )

            const updated = yield* refuse(
                mappings.update(input.mappingId, {
                    ...(input.subdomain !== undefined
                        ? { subdomain: input.subdomain }
                        : {}),
                    ...(input.basePath !== undefined
                        ? { basePath: input.basePath }
                        : {}),
                    ...(input.isPrimary !== undefined
                        ? { isPrimary: input.isPrimary }
                        : {}),
                    ...(input.sslEnabled !== undefined
                        ? { sslEnabled: input.sslEnabled }
                        : {}),
                    ...(input.sslProvider !== undefined
                        ? { sslProvider: input.sslProvider }
                        : {}),
                })
            )
            if (!updated) {
                return yield* Effect.fail(
                    toFailure(
                        new ServiceDomainMappingUpdateError({
                            mappingId: input.mappingId,
                        })
                    )
                )
            }

            const fullUrl = yield* refuse(mappings.getFullUrl(updated.id))
            if (!fullUrl) {
                return yield* Effect.fail(
                    toFailure(
                        new ServiceDomainMappingNotFoundError({
                            identifier: updated.id,
                        })
                    )
                )
            }

            // The host or path may have changed: re-derive this service's routes now.
            yield* resyncServiceRoutes(updated.serviceId, projectDomain.domain)

            return {
                ...DomainAdapter.toServiceDomainMappingWithUrl(
                    updated,
                    fullUrl
                ),
                domain: projectDomain.domain,
            }
        })
    }

    setPrimaryServiceDomain(input: {
        readonly serviceId: string
        readonly mappingId: string
        readonly requesterId: string
    }) {
        return Effect.gen(function* () {
            const mappings = yield* ServiceDomainMappingRepository
            const domains = yield* ProjectDomainRepository

            const mapping = yield* refuse(mappings.findById(input.mappingId))
            if (!mapping) {
                return yield* Effect.fail(
                    toFailure(
                        new ServiceDomainMappingNotFoundError({
                            identifier: input.mappingId,
                        })
                    )
                )
            }
            if (mapping.serviceId !== input.serviceId) {
                return yield* Effect.fail(
                    toFailure(
                        new ServiceMappingMismatchError({
                            mappingId: input.mappingId,
                            serviceId: input.serviceId,
                        })
                    )
                )
            }

            const projectDomain = yield* refuse(
                domains.findById(mapping.projectDomainId)
            )
            if (!projectDomain) {
                return yield* Effect.fail(
                    toFailure(
                        new ProjectDomainNotFoundError({
                            identifier: mapping.projectDomainId,
                        })
                    )
                )
            }

            yield* assertAccess(projectDomain.projectId, input.requesterId)

            const allMappings = yield* refuse(
                mappings.findByServiceId(input.serviceId)
            )
            yield* Effect.all(
                allMappings
                    .filter(
                        (serviceMapping) =>
                            serviceMapping.id !== input.mappingId &&
                            serviceMapping.isPrimary
                    )
                    .map((serviceMapping) =>
                        refuse(
                            mappings.update(serviceMapping.id, {
                                isPrimary: false,
                            })
                        )
                    )
            )

            const updated = yield* refuse(
                mappings.update(input.mappingId, { isPrimary: true })
            )
            if (!updated) {
                return yield* Effect.fail(
                    toFailure(
                        new SetPrimaryDomainError({
                            serviceId: input.serviceId,
                            mappingId: input.mappingId,
                        })
                    )
                )
            }

            const fullUrl = yield* refuse(mappings.getFullUrl(updated.id))
            if (!fullUrl) {
                return yield* Effect.fail(
                    toFailure(
                        new ServiceDomainMappingNotFoundError({
                            identifier: updated.id,
                        })
                    )
                )
            }

            const domain = yield* refuse(
                domains.findById(updated.projectDomainId)
            )
            if (!domain) {
                return yield* Effect.fail(
                    toFailure(
                        new ProjectDomainNotFoundError({
                            identifier: updated.projectDomainId,
                        })
                    )
                )
            }

            // `isPrimary` decides the route priority: sync so the primary host answers first now.
            yield* resyncServiceRoutes(updated.serviceId, domain.domain)

            return {
                ...DomainAdapter.toServiceDomainMappingWithUrl(
                    updated,
                    fullUrl
                ),
                domain: domain.domain,
            }
        })
    }

    removeServiceDomain(input: {
        readonly serviceId: string
        readonly mappingId: string
        readonly requesterId: string
    }) {
        return Effect.gen(function* () {
            const mappings = yield* ServiceDomainMappingRepository
            const domains = yield* ProjectDomainRepository

            const mapping = yield* refuse(mappings.findById(input.mappingId))
            if (!mapping) {
                return yield* Effect.fail(
                    toFailure(
                        new ServiceDomainMappingNotFoundError({
                            identifier: input.mappingId,
                        })
                    )
                )
            }
            if (mapping.serviceId !== input.serviceId) {
                return yield* Effect.fail(
                    toFailure(
                        new ServiceMappingMismatchError({
                            mappingId: input.mappingId,
                            serviceId: input.serviceId,
                        })
                    )
                )
            }

            const projectDomain = yield* refuse(
                domains.findById(mapping.projectDomainId)
            )
            if (!projectDomain) {
                return yield* Effect.fail(
                    toFailure(
                        new ProjectDomainNotFoundError({
                            identifier: mapping.projectDomainId,
                        })
                    )
                )
            }

            yield* assertAccess(projectDomain.projectId, input.requesterId)

            // The provider record the mapping provisioned is not a row: deleting the mapping
            // alone would leave the host answering from the zone. Release it first — an
            // already-missing record is fine, one the provider refuses to delete is reported.
            // Another mapping may answer on the same host (a different base path): the record
            // is shared with it, so it stays until the last one goes.
            const host = mapping.subdomain
                ? `${mapping.subdomain}.${projectDomain.domain}`
                : projectDomain.domain
            const sameHostRemains = (
                yield* refuse(
                    mappings.findByProjectDomainId(mapping.projectDomainId)
                )
            ).some(
                (row) =>
                    row.id !== mapping.id &&
                    row.subdomain === mapping.subdomain
            )
            const orphans = sameHostRemains
                ? []
                : yield* releaseServiceDnsRecords(mapping.serviceId, [host])
            if (orphans.length > 0) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: orphanedRecordReason(orphans),
                    })
                )
            }

            const deleted = yield* refuse(mappings.delete(input.mappingId))
            if (!deleted) {
                return yield* Effect.fail(
                    toFailure(
                        new ServiceDomainMappingDeletionError({
                            mappingId: input.mappingId,
                        })
                    )
                )
            }

            // The host must stop answering now: the sync deactivates the route it no longer maps.
            yield* resyncServiceRoutes(mapping.serviceId, projectDomain.domain)

            return {
                success: true,
                message: 'Domain mapping removed from service successfully',
            }
        })
    }
}

/** The service's public surface is exactly the implementation's methods. */
export type DomainServiceServiceShape = DomainServiceServiceImpl

/** Effect key = NestJS token. */
export class DomainServiceService extends Context.Service<
    DomainServiceService,
    DomainServiceServiceShape
>()('project/DomainServiceService') {
    /** Resolves the requirements the methods name when the layer is built. */
    static readonly live: DomainServiceServiceShape =
        new DomainServiceServiceImpl()
}
