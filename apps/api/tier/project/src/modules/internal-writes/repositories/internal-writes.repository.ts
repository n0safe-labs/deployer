import { and, desc, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { fleetInternalContract } from '@deployer/fleet-contracts'
import type {
    ProjectDomainCertificatesByDomainIdInput,
    ProjectDomainCertificatesByDomainIdOutput,
    ProjectFindDomainCertificateInput,
    ProjectFindDomainCertificateOutput,
    ProjectListDomainCertificatesOutput,
    ProjectPromotePreviewMappingInput,
    ProjectPromotePreviewMappingOutput,
    ProjectUpsertDomainCertificateInput,
    ProjectUpsertDomainCertificateOutput,
} from '@deployer/project-contracts/modules/service/internal'
import {
    domainCertificates,
    projectDomains,
    serviceDomainMappings,
} from '@deployer/schema/global/project/domain'
import {
    DatabasePort,
    StorageFailure,
    storage,
} from '@deployer/shared/core/modules/database/storage'
import {
    PeerReads,
    requirePeerReads,
} from '@deployer/shared/core/modules/peer-reads/index'

export type InternalWritesRepositoryShape = {
    readonly listDomainCertificates: () => Effect.Effect<
        ProjectListDomainCertificatesOutput,
        StorageFailure,
        DatabasePort
    >
    readonly findDomainCertificate: (
        input: ProjectFindDomainCertificateInput
    ) => Effect.Effect<
        ProjectFindDomainCertificateOutput,
        StorageFailure,
        DatabasePort
    >
    readonly upsertDomainCertificate: (
        input: ProjectUpsertDomainCertificateInput
    ) => Effect.Effect<
        ProjectUpsertDomainCertificateOutput,
        StorageFailure,
        DatabasePort
    >
    readonly domainCertificatesByDomainId: (
        input: ProjectDomainCertificatesByDomainIdInput
    ) => Effect.Effect<
        ProjectDomainCertificatesByDomainIdOutput,
        StorageFailure,
        DatabasePort
    >
    readonly promotePreviewMapping: (
        input: ProjectPromotePreviewMappingInput
    ) => Effect.Effect<
        ProjectPromotePreviewMappingOutput,
        StorageFailure,
        DatabasePort
    >
}

export class InternalWritesRepositoryImpl implements InternalWritesRepositoryShape {
    constructor(private readonly peer?: PeerReads) {}

    listDomainCertificates(): ReturnType<
        InternalWritesRepositoryShape['listDomainCertificates']
    > {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .select()
                    .from(domainCertificates)
                    .orderBy(desc(domainCertificates.lastCheckedAt))
            )
            return { certificates: rows }
        })
    }

    findDomainCertificate(
        input: ProjectFindDomainCertificateInput
    ): ReturnType<InternalWritesRepositoryShape['findDomainCertificate']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .select()
                    .from(domainCertificates)
                    .where(
                        and(
                            eq(
                                domainCertificates.projectDomainId,
                                input.projectDomainId
                            ),
                            eq(domainCertificates.host, input.host)
                        )
                    )
                    .limit(1)
            )
            return { certificate: rows[0] ?? null }
        })
    }

    upsertDomainCertificate(
        input: ProjectUpsertDomainCertificateInput
    ): ReturnType<InternalWritesRepositoryShape['upsertDomainCertificate']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .insert(domainCertificates)
                    .values({
                        projectDomainId: input.projectDomainId,
                        host: input.host,
                        status: input.status,
                        issuer: input.issuer ?? null,
                        subject: input.subject ?? null,
                        notBefore: input.notBefore ?? null,
                        notAfter: input.notAfter ?? null,
                        lastError: input.lastError ?? null,
                        lastCheckedAt: input.lastCheckedAt ?? new Date(),
                    })
                    .onConflictDoUpdate({
                        target: [
                            domainCertificates.projectDomainId,
                            domainCertificates.host,
                        ],
                        set: {
                            status: input.status,
                            issuer: input.issuer ?? null,
                            subject: input.subject ?? null,
                            notBefore: input.notBefore ?? null,
                            notAfter: input.notAfter ?? null,
                            lastError: input.lastError ?? null,
                            lastCheckedAt: input.lastCheckedAt ?? new Date(),
                            updatedAt: new Date(),
                        },
                    })
                    .returning()
            )
            const certificate = rows[0]
            if (!certificate) {
                return yield* Effect.fail(
                    new StorageFailure({
                        cause: new Error('upsert returned no row'),
                    })
                )
            }
            return { certificate }
        })
    }

    domainCertificatesByDomainId(
        input: ProjectDomainCertificatesByDomainIdInput
    ): ReturnType<
        InternalWritesRepositoryShape['domainCertificatesByDomainId']
    > {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const rows = yield* storage(database, (db) =>
                db
                    .select()
                    .from(domainCertificates)
                    .where(
                        eq(
                            domainCertificates.projectDomainId,
                            input.projectDomainId
                        )
                    )
            )
            return { certificates: rows }
        })
    }

    promotePreviewMapping(
        input: ProjectPromotePreviewMappingInput
    ): ReturnType<InternalWritesRepositoryShape['promotePreviewMapping']> {
        const peerReads = this.peer
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const mappings = yield* storage(database, (db) =>
                db
                    .select({
                        mappingId: serviceDomainMappings.id,
                        isPrimary: serviceDomainMappings.isPrimary,
                        orgDomain: projectDomains.domain,
                    })
                    .from(serviceDomainMappings)
                    .innerJoin(
                        projectDomains,
                        eq(
                            serviceDomainMappings.projectDomainId,
                            projectDomains.id
                        )
                    )
                    .where(
                        and(
                            eq(
                                serviceDomainMappings.serviceId,
                                input.serviceId
                            ),
                            eq(
                                projectDomains.verificationStatus,
                                'verified'
                            )
                        )
                    )
                    .orderBy(serviceDomainMappings.createdAt)
            )
            const primary =
                mappings.find((mapping) => mapping.isPrimary) ?? mappings[0]
            if (!primary) {
                return {
                    promoted: false,
                    host: null,
                    reason: 'no_domain_mapping',
                }
            }

            const host = `${input.previewName}.${primary.orgDomain}`
            const projectDomainRows = yield* storage(database, (db) =>
                db
                    .select({
                        projectDomainId: serviceDomainMappings.projectDomainId,
                    })
                    .from(serviceDomainMappings)
                    .where(eq(serviceDomainMappings.id, primary.mappingId))
                    .limit(1)
            )
            const projectDomainId =
                projectDomainRows[0]?.projectDomainId ?? null
            if (!projectDomainId) {
                return {
                    promoted: false,
                    host,
                    reason: 'primary_mapping_missing',
                }
            }

            const duplicates = yield* storage(database, (db) =>
                db
                    .select()
                    .from(serviceDomainMappings)
                    .where(
                        and(
                            eq(
                                serviceDomainMappings.projectDomainId,
                                projectDomainId
                            ),
                            eq(
                                serviceDomainMappings.subdomain,
                                input.previewName
                            )
                        )
                    )
            )
            if (duplicates.length > 0) {
                return {
                    promoted: false,
                    host,
                    reason: 'subdomain_already_stable',
                }
            }

            const createdRows = yield* storage(database, (db) =>
                db
                    .insert(serviceDomainMappings)
                    .values({
                        serviceId: input.serviceId,
                        projectDomainId,
                        subdomain: input.previewName,
                        basePath: null,
                        isPrimary: false,
                        sslEnabled: true,
                        sslProvider: 'letsencrypt',
                    })
                    .returning()
            )
            const created = createdRows[0]
            if (!created) {
                return yield* Effect.fail(
                    new StorageFailure({
                        cause: new Error('insert returned no row'),
                    })
                )
            }

            const peer = yield* requirePeerReads(peerReads)
            yield* peer.call('fleet', fleetInternalContract, (client) =>
                client.ingressSyncServiceRoutes({
                    serviceId: input.serviceId,
                    options: { healthCheckPath: '/health' },
                })
            )
            yield* peer.call('fleet', fleetInternalContract, (client) =>
                client.previewDeactivateByFullDomain({ fullDomain: host })
            )
            yield* Effect.logInfo(
                `Preview promoted to stable mapping: ${host} (service=${input.serviceId})`
            )
            return { promoted: true, host, mappingId: created.id }
        })
    }
}

export class InternalWritesRepository extends Context.Service<
    InternalWritesRepository,
    InternalWritesRepositoryShape
>()('project/InternalWritesRepository') {
    static readonly live: InternalWritesRepositoryShape =
        new InternalWritesRepositoryImpl()
}
