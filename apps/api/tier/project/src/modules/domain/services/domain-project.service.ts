import { Context, Effect } from 'effect'

import { DomainAdapter } from '@deployer/shared/core/modules/domain/adapters/domain.adapter'
import {
    DomainAlreadyExistsError,
    DomainReservedHostError,
} from '@deployer/shared/core/modules/domain/errors/domain-errors'
import {
    ProjectDomainDeletionError,
    ProjectDomainNotFoundError,
    ProjectDomainUpdateError,
} from '@deployer/shared/core/modules/domain/errors/index'
import { ProjectDomainRepository } from '@deployer/shared/core/modules/domain/repositories/project-domain.repository'
import { ServiceDomainMappingRepository } from '@deployer/shared/core/modules/domain/repositories/service-domain-mapping.repository'
import { DomainVerificationService } from '@deployer/shared/core/modules/domain/services/domain-verification.service'
import { IngressLanesService } from '@deployer/shared/core/modules/platform-ingress/services/ingress-lanes.service'
import {
    isReservedHost,
    reservedHosts,
} from '@deployer/shared/core/modules/platform-ingress/services/reserved-hosts'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'

import { toFailure, refuse } from '@/modules/project/project-effects'

export type AddProjectDomainInput = {
    readonly projectId: string
    readonly domain: string
    readonly verificationMethod: 'txt_record' | 'cname_record'
    readonly allowedSubdomains: string[]
    readonly isPrimary: boolean
}

export type UpdateProjectDomainInput = {
    readonly domainId: string
    readonly allowedSubdomains?: string[]
    readonly isPrimary?: boolean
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

/** The project-domain use cases, composed as Effects over the shared tables. */
export class DomainProjectServiceImpl {
    addProjectDomain(input: AddProjectDomainInput, requesterId: string) {
        return Effect.gen(function* () {
            yield* assertAccess(input.projectId, requesterId)

            // A tenant may not claim a host the platform itself answers on (NET-006):
            // the ingress drops such routes, but rejecting the name here is what tells
            // the operator why instead of leaving a domain that can never route.
            const lanes = yield* IngressLanesService
            const current = yield* lanes.getLanes()
            const reserved = reservedHosts([
                current.private.domain,
                current.public?.domain,
            ])
            if (isReservedHost(input.domain, reserved)) {
                return yield* Effect.fail(
                    toFailure(
                        new DomainReservedHostError({ domain: input.domain })
                    )
                )
            }

            const domains = yield* ProjectDomainRepository
            const existing = yield* refuse(
                domains.findByProjectAndDomain(input.projectId, input.domain)
            )
            if (existing) {
                return yield* Effect.fail(
                    toFailure(
                        new DomainAlreadyExistsError({
                            projectId: input.projectId,
                            domain: input.domain,
                        })
                    )
                )
            }

            const verification = yield* DomainVerificationService
            const verifiedElsewhere = yield* refuse(
                domains.isVerifiedInOtherProject(input.domain, input.projectId)
            )
            if (verifiedElsewhere) {
                return yield* Effect.fail(
                    toFailure(
                        new DomainAlreadyExistsError({
                            projectId: input.projectId,
                            domain: input.domain,
                        })
                    )
                )
            }

            const verificationToken = crypto.randomUUID().replace(/-/g, '')
            const projectDomain = yield* refuse(
                domains.create({
                    projectId: input.projectId,
                    domain: input.domain,
                    // Verification is TXT-only: one record, one verifier, one dialog.
                    verificationMethod: 'txt_record',
                    verificationToken,
                    dnsRecordChecked: false,
                    verificationStatus: 'pending',
                    allowedSubdomains: input.allowedSubdomains,
                    isPrimary: input.isPrimary,
                })
            )

            // One source of truth: the verifier generates the instructions the dialog and the DNS form render.
            const verificationInstructions =
                verification.getVerificationInstructions(
                    input.domain,
                    verificationToken
                )

            // Check immediately; a miss is retried by the sweep, so the operator never has to click Verify.
            yield* verification
                .verifyProjectDomain(input.projectId, projectDomain.id)
                .pipe(
                    Effect.catch((error) =>
                        Effect.logWarning(
                            `Initial verification of ${input.domain} failed: ${error.message}`
                        )
                    )
                )

            const refreshed = yield* refuse(domains.findById(projectDomain.id))
            const contract = DomainAdapter.toProjectDomainContract(
                refreshed ?? projectDomain
            )

            return {
                projectDomain: { ...contract, verificationInstructions },
                verificationInstructions,
                suggestions: {
                    commonSubdomains: ['api', 'www', 'app', 'admin', 'staging'],
                    wildcardOption: '*',
                },
            }
        })
    }

    listProjectDomains(input: { readonly projectId: string }) {
        return Effect.gen(function* () {
            const domains = yield* ProjectDomainRepository
            const projectDomains = yield* refuse(
                domains.findByProjectId(input.projectId)
            )
            return projectDomains.map((projectDomain) =>
                DomainAdapter.toProjectDomainContract(projectDomain)
            )
        })
    }

    getAvailableDomains(input: { readonly projectId: string }) {
        return Effect.gen(function* () {
            const domains = yield* ProjectDomainRepository
            const mappings = yield* ServiceDomainMappingRepository

            const availableDomains = yield* refuse(
                domains.getAvailableDomainsForProject(input.projectId)
            )

            return yield* Effect.all(
                availableDomains.map((availableDomain) =>
                    Effect.gen(function* () {
                        const alreadySelected = yield* refuse(
                            mappings.hasProjectDomainMappings(
                                availableDomain.id
                            )
                        )
                        return {
                            id: availableDomain.id,
                            domain: availableDomain.domain,
                            verificationStatus: 'verified' as const,
                            verifiedAt: availableDomain.verifiedAt,
                            alreadySelected,
                        }
                    })
                )
            )
        })
    }

    getAvailableDomainsForService(input: {
        readonly projectId: string
        readonly serviceId?: string
    }) {
        return Effect.gen(function* () {
            const domains = yield* ProjectDomainRepository
            const mappings = yield* ServiceDomainMappingRepository

            const projectDomains = yield* refuse(
                domains.findByProjectId(input.projectId)
            )

            return yield* Effect.all(
                projectDomains.map((projectDomain) =>
                    Effect.gen(function* () {
                        const domainMappings = yield* refuse(
                            mappings.findByProjectDomainId(projectDomain.id)
                        )

                        const existingMappings = yield* Effect.all(
                            domainMappings
                                .filter(
                                    (mapping) =>
                                        !input.serviceId ||
                                        mapping.serviceId !== input.serviceId
                                )
                                .map((mapping) =>
                                    Effect.gen(function* () {
                                        const fullUrl = yield* refuse(
                                            mappings.getFullUrl(mapping.id)
                                        )
                                        return {
                                            serviceId: mapping.serviceId,
                                            serviceName: mapping.serviceId,
                                            subdomain: mapping.subdomain,
                                            basePath: mapping.basePath,
                                            fullUrl: fullUrl ?? '',
                                        }
                                    })
                                )
                        )

                        return {
                            projectDomainId: projectDomain.id,
                            domain: projectDomain.domain,
                            allowedSubdomains: projectDomain.allowedSubdomains,
                            isPrimary: projectDomain.isPrimary,
                            existingMappings,
                        }
                    })
                )
            )
        })
    }

    updateProjectDomain(input: UpdateProjectDomainInput, requesterId: string) {
        return Effect.gen(function* () {
            const domains = yield* ProjectDomainRepository

            const projectDomain = yield* refuse(
                domains.findById(input.domainId)
            )
            if (!projectDomain) {
                return yield* Effect.fail(
                    toFailure(
                        new ProjectDomainNotFoundError({
                            identifier: input.domainId,
                        })
                    )
                )
            }

            yield* assertAccess(projectDomain.projectId, requesterId)

            const updated = yield* refuse(
                domains.update(input.domainId, {
                    ...(input.allowedSubdomains !== undefined
                        ? { allowedSubdomains: input.allowedSubdomains }
                        : {}),
                    ...(input.isPrimary !== undefined
                        ? { isPrimary: input.isPrimary }
                        : {}),
                })
            )
            if (!updated) {
                return yield* Effect.fail(
                    toFailure(
                        new ProjectDomainUpdateError({
                            domainId: input.domainId,
                        })
                    )
                )
            }

            return DomainAdapter.toProjectDomainContract(updated)
        })
    }

    verifyProjectDomain(input: {
        readonly projectId: string
        readonly domainId: string
        readonly requesterId: string
    }) {
        return Effect.gen(function* () {
            yield* assertAccess(input.projectId, input.requesterId)

            const verification = yield* DomainVerificationService
            return yield* refuse(
                verification.verifyProjectDomain(
                    input.projectId,
                    input.domainId
                )
            )
        })
    }

    removeProjectDomain(input: {
        readonly domainId: string
        readonly requesterId: string
    }) {
        return Effect.gen(function* () {
            const domains = yield* ProjectDomainRepository
            const mappings = yield* ServiceDomainMappingRepository

            const projectDomain = yield* refuse(
                domains.findById(input.domainId)
            )
            if (!projectDomain) {
                return yield* Effect.fail(
                    toFailure(
                        new ProjectDomainNotFoundError({
                            identifier: input.domainId,
                        })
                    )
                )
            }

            yield* assertAccess(projectDomain.projectId, input.requesterId)

            const affectedServices = yield* refuse(
                mappings.countByProjectDomainId(input.domainId)
            )
            const deleted = yield* refuse(domains.delete(input.domainId))
            if (!deleted) {
                return yield* Effect.fail(
                    toFailure(
                        new ProjectDomainDeletionError({
                            domainId: input.domainId,
                        })
                    )
                )
            }

            return {
                success: true,
                message: 'Domain removed from project successfully',
                affectedServices,
            }
        })
    }
}

/** The service's public surface is exactly the implementation's methods. */
export type DomainProjectServiceShape = DomainProjectServiceImpl

/** Effect key = NestJS token. */
export class DomainProjectService extends Context.Service<
    DomainProjectService,
    DomainProjectServiceShape
>()('project/DomainProjectService') {
    /** Resolves the requirements the methods name when the layer is built. */
    static readonly live: DomainProjectServiceShape =
        new DomainProjectServiceImpl()
}
