import { Context, Effect } from 'effect'

import type {
    StatusDomainChallengeType,
    StatusDomainTlsStatus,
    StatusDomainVerificationOutcome,
    StatusDomainVerificationStatus,
} from '@deployer/bff-contracts/modules/status-domains/status-domains'
import type {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

/** The canonical `status_pages` row for a root group and tenant. */
export type StatusDomainPageRecord = {
    readonly id: string
    readonly organizationId: string
    readonly rootGroupId: string
    readonly slug: string
}

/** Internal domain row; the service maps it to the secret-free contract view. */
export type StatusDomainRecord = {
    readonly id: string
    readonly organizationId: string
    readonly statusPageId: string
    readonly hostname: string
    readonly challengeType: StatusDomainChallengeType
    readonly challengeName: string
    readonly challengeToken: string
    readonly verificationStatus: StatusDomainVerificationStatus
    readonly lastVerifiedAt: Date | null
    readonly verificationError: string | null
    readonly tlsStatus: StatusDomainTlsStatus
    readonly certificateSubject: string | null
    readonly certificateIssuer: string | null
    readonly certificateSerial: string | null
    readonly certificateFingerprintSha256: string | null
    readonly certificateNotBefore: Date | null
    readonly certificateNotAfter: Date | null
    readonly certificateSans: readonly string[]
    readonly tlsLastError: string | null
    readonly tlsRequestedAt: Date | null
    readonly tlsIssuedAt: Date | null
    readonly tlsNextRenewalAt: Date | null
    readonly isActive: boolean
    readonly rowVersion: number
    readonly createdBy: string | null
    readonly updatedBy: string | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type StatusDomainVerificationRecord = {
    readonly id: string
    readonly domainId: string
    readonly checkedAt: Date
    readonly outcome: StatusDomainVerificationOutcome
    readonly dependency: string | null
    readonly error: string | null
    readonly detail: Record<string, unknown>
    readonly checkedBy: string | null
}

export type NewStatusDomainInput = {
    readonly organizationId: string
    readonly statusPageId: string
    readonly hostname: string
    readonly challengeType: StatusDomainChallengeType
    readonly challengeName: string
    readonly challengeToken: string
    readonly createdBy: string | null
}

export type StatusDomainPatch = {
    readonly verificationStatus?: StatusDomainVerificationStatus
    readonly lastVerifiedAt?: Date | null
    readonly verificationError?: string | null
    readonly tlsStatus?: StatusDomainTlsStatus
    readonly certificateSubject?: string | null
    readonly certificateIssuer?: string | null
    readonly certificateSerial?: string | null
    readonly certificateFingerprintSha256?: string | null
    readonly certificateNotBefore?: Date | null
    readonly certificateNotAfter?: Date | null
    readonly certificateSans?: readonly string[]
    readonly tlsLastError?: string | null
    readonly tlsRequestedAt?: Date | null
    readonly tlsIssuedAt?: Date | null
    readonly tlsNextRenewalAt?: Date | null
    readonly updatedBy?: string | null
}

export type NewStatusDomainVerificationInput = {
    readonly domainId: string
    readonly checkedAt: Date
    readonly outcome: StatusDomainVerificationOutcome
    readonly dependency: string | null
    readonly error: string | null
    readonly detail: Record<string, unknown>
    readonly checkedBy: string | null
}

export type StatusDomainRepositoryShape = {
    readonly findStatusPageByRootGroupId: (
        rootGroupId: string,
        organizationId: string
    ) => Effect.Effect<
        StatusDomainPageRecord | null,
        StorageFailure,
        DatabasePort
    >
    /** Insert a draft status page unless root/slug already claims one; null on slug conflict. */
    readonly ensureStatusPageForRoot: (input: {
        readonly organizationId: string
        readonly rootGroupId: string
        readonly slug: string
        readonly title: string
    }) => Effect.Effect<
        StatusDomainPageRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly findDomainByHostname: (
        hostname: string
    ) => Effect.Effect<
        { readonly id: string } | null,
        StorageFailure,
        DatabasePort
    >
    readonly listDomains: (
        statusPageId: string,
        organizationId: string
    ) => Effect.Effect<
        readonly StatusDomainRecord[],
        StorageFailure,
        DatabasePort
    >
    readonly findDomainForRoot: (input: {
        readonly domainId: string
        readonly organizationId: string
        readonly rootGroupId: string
    }) => Effect.Effect<StatusDomainRecord | null, StorageFailure, DatabasePort>
    /** Insert; returns null when the globally unique hostname already exists. */
    readonly insertDomain: (
        input: NewStatusDomainInput
    ) => Effect.Effect<StatusDomainRecord | null, StorageFailure, DatabasePort>
    readonly updateDomain: (input: {
        readonly domainId: string
        readonly organizationId: string
        readonly statusPageId: string
        readonly expectedRowVersion: number
        readonly patch: StatusDomainPatch
    }) => Effect.Effect<StatusDomainRecord | null, StorageFailure, DatabasePort>
    readonly deleteDomain: (input: {
        readonly domainId: string
        readonly organizationId: string
        readonly statusPageId: string
        readonly expectedRowVersion: number
    }) => Effect.Effect<boolean, StorageFailure, DatabasePort>
    readonly recordVerification: (input: {
        readonly domainId: string
        readonly organizationId: string
        readonly statusPageId: string
        readonly expectedRowVersion: number
        readonly patch: StatusDomainPatch
        readonly attempt: NewStatusDomainVerificationInput
    }) => Effect.Effect<
        {
            readonly domain: StatusDomainRecord
            readonly attempt: StatusDomainVerificationRecord
        } | null,
        StorageFailure,
        DatabasePort
    >
    readonly listVerifications: (input: {
        readonly domainId: string
        readonly limit: number
    }) => Effect.Effect<
        readonly StatusDomainVerificationRecord[],
        StorageFailure,
        DatabasePort
    >
}

export class StatusDomainRepositoryPort extends Context.Service<
    StatusDomainRepositoryPort,
    StatusDomainRepositoryShape
>()('bff/StatusDomainRepositoryPort') {}

/** One DNS lookup result: observed values, or a resolver-dependency failure. */
export type DomainResolverLookup =
    | { readonly ok: true; readonly values: readonly string[] }
    | {
          readonly ok: false
          readonly code: 'unavailable'
          readonly reason: string
      }

export type DomainResolverShape = {
    readonly resolveTxt: (name: string) => Effect.Effect<DomainResolverLookup>
    readonly resolveCname: (name: string) => Effect.Effect<DomainResolverLookup>
}

export class DomainResolverPort extends Context.Service<
    DomainResolverPort,
    DomainResolverShape
>()('bff/DomainResolverPort') {}

export type AcmeCertificateSolverInput = {
    readonly domainId: string
    readonly hostname: string
    readonly challengeName: string
    readonly challengeToken: string
}

export type AcmeCertificateSolverCertificate = {
    readonly subject: string
    readonly issuer: string
    readonly serial: string
    readonly fingerprintSha256: string
    readonly notBefore: Date | string
    readonly notAfter: Date | string
    readonly sans: readonly string[]
}

export type AcmeCertificateSolverResult =
    | { readonly status: 'issued'; readonly certificatePem: string }
    | {
          readonly status: 'issued'
          readonly certificate: AcmeCertificateSolverCertificate
      }
    | { readonly status: 'pending'; readonly detail: string | null }
    | { readonly status: 'failed'; readonly detail: string }
    | {
          readonly status: 'unavailable'
          readonly dependency: string
          readonly manualPath: string
      }

export type AcmeCertificateSolverShape = {
    readonly requestCertificate: (
        input: AcmeCertificateSolverInput
    ) => Effect.Effect<AcmeCertificateSolverResult, unknown>
}

export class AcmeCertificateSolverPort extends Context.Service<
    AcmeCertificateSolverPort,
    AcmeCertificateSolverShape
>()('bff/AcmeCertificateSolverPort') {}
