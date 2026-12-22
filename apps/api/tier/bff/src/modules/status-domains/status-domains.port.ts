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
import type { EdgeProviderRegistry } from '@deployer/shared/core/modules/edge/edge-provider.registry'
import type { ClusterSettings } from '@deployer/shared/core/modules/mesh-node/cluster-settings/cluster-settings'
import type { IngressLanesService } from '@deployer/shared/core/modules/platform-ingress/services/ingress-lanes/ingress-lanes.service'
import type { PlatformConfigService } from '@deployer/shared/core/modules/platform-ingress/services/platform-config.service'
import type { PlatformWebTargetService } from '@deployer/shared/core/modules/platform-ingress/services/platform-web-target/platform-web-target.service'

/** The canonical `status_pages` row for a root group and tenant. */
export type StatusDomainPageRecord = {
    readonly id: string
    readonly organizationId: string
    readonly rootGroupId: string
    readonly slug: string
}

/** Publication state of the status page a domain belongs to. */
export type StatusDomainPageState = {
    readonly id: string
    readonly slug: string
    readonly isEnabled: boolean
}

export type StatusDomainRouteTarget =
    | { readonly kind: 'api' }
    | {
          readonly kind: 'container'
          readonly name: string
          readonly port: number
      }
    | { readonly kind: 'url'; readonly url: string }

export type StatusDomainRouteBindingStatus =
    'published' | 'refused' | 'withdrawn'

export type StatusDomainRouteTlsLane = 'public' | 'public-tls'
export type StatusDomainRouteTlsMode = 'acme' | 'edge' | 'none'

export type StatusDomainRouteRefusal = {
    readonly code: string
    readonly dependency: string
    readonly manualPath: string
    readonly message: string
}

export type StatusDomainRouteBindingRecord = {
    readonly id: string
    readonly domainId: string
    readonly organizationId: string
    readonly hostname: string
    readonly routeName: string
    readonly provider: string
    readonly routeRef: string | null
    readonly target: StatusDomainRouteTarget | null
    readonly tlsLane: StatusDomainRouteTlsLane | null
    readonly tlsMode: StatusDomainRouteTlsMode | null
    readonly status: StatusDomainRouteBindingStatus
    readonly refusal: StatusDomainRouteRefusal | null
    readonly publishedAt: Date | null
    readonly withdrawnAt: Date | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type StatusDomainRouteBindingInput = {
    readonly domainId: string
    readonly organizationId: string
    readonly hostname: string
    readonly routeName: string
    readonly provider: string
    readonly routeRef: string | null
    readonly target: StatusDomainRouteTarget | null
    readonly tlsLane: StatusDomainRouteTlsLane | null
    readonly tlsMode: StatusDomainRouteTlsMode | null
    readonly status: StatusDomainRouteBindingStatus
    readonly refusal: StatusDomainRouteRefusal | null
    readonly publishedAt: Date | null
    readonly withdrawnAt: Date | null
    readonly updatedAt: Date
}

export type StatusDomainCertificateVersionStatus =
    'active' | 'superseded' | 'revoked'

export type StatusDomainCertificateVersionSource = 'acme' | 'manual'

export type StatusDomainCertificateVersionRecord = {
    readonly id: string
    readonly domainId: string
    readonly organizationId: string
    readonly version: number
    readonly status: StatusDomainCertificateVersionStatus
    readonly source: StatusDomainCertificateVersionSource
    readonly subject: string
    readonly issuer: string
    readonly serial: string
    readonly fingerprintSha256: string
    readonly notBefore: Date
    readonly notAfter: Date
    readonly sans: readonly string[]
    readonly nextRenewalAt: Date | null
    readonly requestedAt: Date | null
    readonly issuedAt: Date
    readonly createdBy: string | null
    readonly supersededAt: Date | null
    readonly createdAt: Date
}

export type NewStatusDomainCertificateVersionInput = {
    readonly domainId: string
    readonly organizationId: string
    readonly statusPageId: string
    readonly expectedRowVersion: number
    readonly patch: StatusDomainPatch
    readonly source: StatusDomainCertificateVersionSource
    readonly certificate: {
        readonly subject: string
        readonly issuer: string
        readonly serial: string
        readonly fingerprintSha256: string
        readonly notBefore: Date
        readonly notAfter: Date
        readonly sans: readonly string[]
        readonly nextRenewalAt: Date | null
    }
    readonly requestedAt: Date | null
    readonly issuedAt: Date
    readonly createdBy: string | null
    readonly at: Date
}

export type ActivateStatusDomainCertificateVersionInput = {
    readonly domainId: string
    readonly organizationId: string
    readonly statusPageId: string
    readonly expectedRowVersion: number
    readonly versionId: string
    readonly patch: StatusDomainPatch
    readonly at: Date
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
    readonly findStatusPageState: (
        statusPageId: string,
        organizationId: string
    ) => Effect.Effect<
        StatusDomainPageState | null,
        StorageFailure,
        DatabasePort
    >
    readonly findRouteBinding: (
        domainId: string
    ) => Effect.Effect<
        StatusDomainRouteBindingRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly upsertRouteBinding: (
        input: StatusDomainRouteBindingInput
    ) => Effect.Effect<
        StatusDomainRouteBindingRecord,
        StorageFailure,
        DatabasePort
    >
    readonly listCertificateVersions: (
        domainId: string
    ) => Effect.Effect<
        readonly StatusDomainCertificateVersionRecord[],
        StorageFailure,
        DatabasePort
    >
    readonly recordCertificateVersion: (
        input: NewStatusDomainCertificateVersionInput
    ) => Effect.Effect<
        {
            readonly domain: StatusDomainRecord
            readonly version: StatusDomainCertificateVersionRecord
        } | null,
        StorageFailure,
        DatabasePort
    >
    readonly activateCertificateVersion: (
        input: ActivateStatusDomainCertificateVersionInput
    ) => Effect.Effect<
        {
            readonly domain: StatusDomainRecord
            readonly version: StatusDomainCertificateVersionRecord
        } | null,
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

/** Route publication outcome for a verified active custom domain. */
export type StatusDomainRoutePublishInput = {
    readonly domainId: string
    readonly hostname: string
    readonly pageSlug: string
}

export type StatusDomainRoutePublishResult =
    | {
          readonly ok: true
          readonly provider: string
          readonly routeRef: string
          readonly target: StatusDomainRouteTarget
          readonly tlsLane: StatusDomainRouteTlsLane
          readonly tlsMode: StatusDomainRouteTlsMode
      }
    | {
          readonly ok: false
          readonly code: string
          readonly dependency: string
          readonly manualPath: string
          readonly message: string
      }

export type StatusDomainRouteWithdrawInput = {
    readonly domainId: string
    readonly hostname: string
    readonly provider: string | null
    readonly routeRef: string | null
}

export type StatusDomainRouteWithdrawResult =
    | { readonly ok: true }
    | {
          readonly ok: false
          readonly code: string
          readonly dependency: string
          readonly manualPath: string
          readonly message: string
      }

export type StatusDomainRoutePublishServices =
    | IngressLanesService
    | EdgeProviderRegistry
    | PlatformWebTargetService
    | PlatformConfigService
    | ClusterSettings

export type StatusDomainRoutePortShape = {
    readonly publishRoute: (
        input: StatusDomainRoutePublishInput
    ) => Effect.Effect<
        StatusDomainRoutePublishResult,
        unknown,
        StatusDomainRoutePublishServices
    >
    readonly withdrawRoute: (
        input: StatusDomainRouteWithdrawInput
    ) => Effect.Effect<StatusDomainRouteWithdrawResult, unknown>
}

export class StatusDomainRoutePort extends Context.Service<
    StatusDomainRoutePort,
    StatusDomainRoutePortShape
>()('bff/StatusDomainRoutePort') {}
