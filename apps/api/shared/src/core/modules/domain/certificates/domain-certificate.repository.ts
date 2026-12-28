import type { Effect } from 'effect'

import type { DatabasePort, StorageFailure } from '../../database/storage'

export type DomainCertificateStatus =
    | 'valid'
    | 'expiring'
    | 'expired'
    | 'missing'

/** Shape of a `domain_certificates` row (project-owned table). */
export type DomainCertificateRow = {
    id: string
    projectDomainId: string
    host: string
    status: DomainCertificateStatus
    issuer: string | null
    subject: string | null
    notBefore: Date | null
    notAfter: Date | null
    lastError: string | null
    lastCheckedAt: Date
    createdAt: Date
    updatedAt: Date
}

export type DomainCertificateInsert = {
    id?: string
    projectDomainId: string
    host: string
    status?: DomainCertificateStatus
    issuer?: string | null
    subject?: string | null
    notBefore?: Date | null
    notAfter?: Date | null
    lastError?: string | null
    lastCheckedAt?: Date
    createdAt?: Date
    updatedAt?: Date
}

export type DomainCertificateRepositoryShape = {
    /** Every certificate row, newest probe first. */
    readonly list: () => Effect.Effect<
        DomainCertificateRow[],
        StorageFailure,
        DatabasePort
    >
    /** One row per (domain, host): a re-probe updates in place (NET-032). */
    readonly upsert: (
        data: DomainCertificateInsert
    ) => Effect.Effect<DomainCertificateRow, StorageFailure, DatabasePort>
    /** The stored row for one (domain, host), or null before the first probe. */
    readonly find: (
        projectDomainId: string,
        host: string
    ) => Effect.Effect<
        DomainCertificateRow | null,
        StorageFailure,
        DatabasePort
    >
    readonly findByDomainId: (
        projectDomainId: string
    ) => Effect.Effect<DomainCertificateRow[], StorageFailure, DatabasePort>
}
