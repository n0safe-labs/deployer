import { oc } from '@orpc/contract'
import { Context, Effect } from 'effect'
import z from 'zod/v4'

import { route } from '@deployer/orpc-utils/builder'
import {
    PeerReads,
    projectInternalReadsContract,
    requirePeerReads,
} from '@deployer/shared/core/modules/peer-reads/index'

import type { StorageFailure } from '@deployer/shared/core/modules/database/storage'
import type {
    DomainCertificateInsert,
    DomainCertificateRow,
} from '@deployer/shared/core/modules/domain/certificates/domain-certificate.repository'

/**
 * The four project-owned certificate procedures fleet calls.
 *
 * Fleet does not depend on `@deployer/project-contracts`; this mirrors the wire
 * shape of `projectInternalContract` in
 * `packages/contracts/project/modules/service/internal.ts` (prefix
 * `/internal/project`). Keep paths and schemas equal to the owner.
 */
const domainCertificateStatusSchema = z.enum([
    'valid',
    'expiring',
    'expired',
    'missing',
])

const projectDomainCertificateRowSchema = z.object({
    id: z.uuid(),
    projectDomainId: z.uuid(),
    host: z.string(),
    status: domainCertificateStatusSchema,
    issuer: z.string().nullable(),
    subject: z.string().nullable(),
    notBefore: z.coerce.date().nullable(),
    notAfter: z.coerce.date().nullable(),
    lastError: z.string().nullable(),
    lastCheckedAt: z.coerce.date(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})

const projectListDomainCertificatesOutputSchema = z.object({
    certificates: z.array(projectDomainCertificateRowSchema),
})

const projectFindDomainCertificateInputSchema = z.object({
    projectDomainId: z.uuid(),
    host: z.string(),
})

const projectFindDomainCertificateOutputSchema = z.object({
    certificate: projectDomainCertificateRowSchema.nullable(),
})

const projectUpsertDomainCertificateInputSchema = z.object({
    projectDomainId: z.uuid(),
    host: z.string(),
    status: domainCertificateStatusSchema,
    issuer: z.string().nullable(),
    subject: z.string().nullable(),
    notBefore: z.coerce.date().nullable(),
    notAfter: z.coerce.date().nullable(),
    lastError: z.string().nullable(),
    lastCheckedAt: z.coerce.date(),
})

const projectUpsertDomainCertificateOutputSchema = z.object({
    certificate: projectDomainCertificateRowSchema,
})

const projectDomainCertificatesByDomainIdInputSchema = z.object({
    projectDomainId: z.uuid(),
})

const projectDomainCertificatesByDomainIdOutputSchema = z.object({
    certificates: z.array(projectDomainCertificateRowSchema),
})

export const projectCertificatesContract = oc.router({
    listDomainCertificates: route({
        method: 'POST',
        path: '/internal/project/domain-certificates/list',
    })
        .input((b) => b.body(z.object({})))
        .output(projectListDomainCertificatesOutputSchema)
        .build(),
    findDomainCertificate: route({
        method: 'POST',
        path: '/internal/project/domain-certificates/find',
    })
        .input((b) => b.body(projectFindDomainCertificateInputSchema))
        .output(projectFindDomainCertificateOutputSchema)
        .build(),
    upsertDomainCertificate: route({
        method: 'POST',
        path: '/internal/project/domain-certificates/upsert',
    })
        .input((b) => b.body(projectUpsertDomainCertificateInputSchema))
        .output(projectUpsertDomainCertificateOutputSchema)
        .build(),
    domainCertificatesByDomainId: route({
        method: 'POST',
        path: '/internal/project/domain-certificates/by-domain-id',
    })
        .input((b) => b.body(projectDomainCertificatesByDomainIdInputSchema))
        .output(projectDomainCertificatesByDomainIdOutputSchema)
        .build(),
})

type ProjectCertificateRow = z.infer<typeof projectDomainCertificateRowSchema>

const asDate = (value: Date | string): Date =>
    value instanceof Date ? value : new Date(value)

const asNullableDate = (value: Date | string | null): Date | null =>
    value === null ? null : asDate(value)

const toCertificateRow = (
    row: ProjectCertificateRow
): DomainCertificateRow => ({
    id: row.id,
    projectDomainId: row.projectDomainId,
    host: row.host,
    status: row.status,
    issuer: row.issuer,
    subject: row.subject,
    notBefore: asNullableDate(row.notBefore),
    notAfter: asNullableDate(row.notAfter),
    lastError: row.lastError,
    lastCheckedAt: asDate(row.lastCheckedAt),
    createdAt: asDate(row.createdAt),
    updatedAt: asDate(row.updatedAt),
})

export type VerifiedDomainRow = {
    readonly id: string
    readonly projectId: string
    readonly domain: string
    readonly verificationStatus: 'pending' | 'verified' | 'failed'
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type ProjectDomainsAdapterShape = {
    readonly findVerified: () => Effect.Effect<
        VerifiedDomainRow[],
        StorageFailure
    >
}

export class ProjectDomainsAdapter extends Context.Service<
    ProjectDomainsAdapter,
    ProjectDomainsAdapterShape
>()('fleet/reachability/ProjectDomainsAdapter') {
    static readonly live = class ProjectDomainsAdapterImpl implements ProjectDomainsAdapterShape {
        constructor(private readonly peer?: PeerReads) {}

        findVerified(): ReturnType<ProjectDomainsAdapterShape['findVerified']> {
            const peerReads = this.peer
            return Effect.gen(function* () {
                const peer = yield* requirePeerReads(peerReads)
                const { domains } = yield* peer.call(
                    'project',
                    projectInternalReadsContract,
                    (client) => client.verifiedDomains({})
                )
                return domains.map((domain) => ({
                    id: domain.id,
                    projectId: domain.projectId,
                    domain: domain.domain,
                    verificationStatus: domain.verificationStatus,
                    createdAt: domain.createdAt,
                    updatedAt: domain.updatedAt ?? domain.createdAt,
                }))
            })
        }
    }
}

export type DomainCertificatesAdapterShape = {
    readonly list: () => Effect.Effect<DomainCertificateRow[], StorageFailure>
    readonly upsert: (
        data: DomainCertificateInsert
    ) => Effect.Effect<DomainCertificateRow, StorageFailure>
    readonly find: (
        projectDomainId: string,
        host: string
    ) => Effect.Effect<DomainCertificateRow | null, StorageFailure>
    readonly findByDomainId: (
        projectDomainId: string
    ) => Effect.Effect<DomainCertificateRow[], StorageFailure>
}

export class DomainCertificatesAdapter extends Context.Service<
    DomainCertificatesAdapter,
    DomainCertificatesAdapterShape
>()('fleet/reachability/DomainCertificatesAdapter') {
    static readonly live = class DomainCertificatesAdapterImpl implements DomainCertificatesAdapterShape {
        constructor(private readonly peer?: PeerReads) {}

        list(): ReturnType<DomainCertificatesAdapterShape['list']> {
            const peerReads = this.peer
            return Effect.gen(function* () {
                const peer = yield* requirePeerReads(peerReads)
                const { certificates } = yield* peer.call(
                    'project',
                    projectCertificatesContract,
                    (client) => client.listDomainCertificates({})
                )
                return certificates.map(toCertificateRow)
            })
        }

        upsert(
            data: DomainCertificateInsert
        ): ReturnType<DomainCertificatesAdapterShape['upsert']> {
            const peerReads = this.peer
            return Effect.gen(function* () {
                const peer = yield* requirePeerReads(peerReads)
                const { certificate } = yield* peer.call(
                    'project',
                    projectCertificatesContract,
                    (client) =>
                        client.upsertDomainCertificate({
                            projectDomainId: data.projectDomainId,
                            host: data.host,
                            status: data.status ?? 'missing',
                            issuer: data.issuer ?? null,
                            subject: data.subject ?? null,
                            notBefore: data.notBefore ?? null,
                            notAfter: data.notAfter ?? null,
                            lastError: data.lastError ?? null,
                            lastCheckedAt: data.lastCheckedAt ?? new Date(),
                        })
                )
                return toCertificateRow(certificate)
            })
        }

        find(
            projectDomainId: string,
            host: string
        ): ReturnType<DomainCertificatesAdapterShape['find']> {
            const peerReads = this.peer
            return Effect.gen(function* () {
                const peer = yield* requirePeerReads(peerReads)
                const { certificate } = yield* peer.call(
                    'project',
                    projectCertificatesContract,
                    (client) =>
                        client.findDomainCertificate({
                            projectDomainId,
                            host,
                        })
                )
                return certificate === null
                    ? null
                    : toCertificateRow(certificate)
            })
        }

        findByDomainId(
            projectDomainId: string
        ): ReturnType<DomainCertificatesAdapterShape['findByDomainId']> {
            const peerReads = this.peer
            return Effect.gen(function* () {
                const peer = yield* requirePeerReads(peerReads)
                const { certificates } = yield* peer.call(
                    'project',
                    projectCertificatesContract,
                    (client) =>
                        client.domainCertificatesByDomainId({
                            projectDomainId,
                        })
                )
                return certificates.map(toCertificateRow)
            })
        }
    }
}
