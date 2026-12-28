import { Context, Effect } from 'effect'

import type { WorkloadIdentityStatus } from '@deployer/bff-contracts/modules/workload-identity'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import type { ServiceClients } from '@deployer/shared/server'

import type { IdentityReadsPort } from '@/clients/service-clients.clients.port'

import type { Jwks } from './jwt'

export type WorkloadIdentityRecord = {
    readonly id: string
    readonly organizationId: string
    readonly issuer: string
    readonly subject: string
    readonly audience: string
    readonly name: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly serviceId: string | null
    readonly grantedRole: string
    readonly allowedScopes: readonly string[]
    readonly maxTtlSeconds: number | null
    readonly status: WorkloadIdentityStatus
    readonly lastExchangedAt: Date | null
    readonly expiresAt: Date | null
    readonly revokedAt: Date | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type NewWorkloadIdentity = {
    readonly organizationId: string
    readonly issuer: string
    readonly subject: string
    readonly audience: string
    readonly name: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly serviceId: string | null
    readonly grantedRole: string
    readonly allowedScopes: readonly string[]
    readonly maxTtlSeconds: number | null
    readonly expiresAt: Date | null
    readonly createdBy: string | null
}

export type WorkloadIdentityPatch = {
    readonly name?: string
    readonly issuer?: string
    readonly subject?: string
    readonly audience?: string
    readonly projectId?: string | null
    readonly environmentId?: string | null
    readonly serviceId?: string | null
    readonly grantedRole?: string
    readonly allowedScopes?: readonly string[]
    readonly maxTtlSeconds?: number | null
    readonly status?: WorkloadIdentityStatus
    readonly expiresAt?: Date | null
    readonly revokedAt?: Date | null
    readonly lastExchangedAt?: Date | null
}

export type WorkloadIdentityStoreReads = {
    readonly list: (
        organizationId: string
    ) => Effect.Effect<
        readonly WorkloadIdentityRecord[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findById: (
        id: string
    ) => Effect.Effect<
        WorkloadIdentityRecord | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findByIssuerSubject: (
        issuer: string,
        subject: string
    ) => Effect.Effect<
        readonly WorkloadIdentityRecord[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly anyByIssuer: (
        issuer: string
    ) => Effect.Effect<boolean, StorageFailure, ServiceClients | PlatformSecret>
    readonly create: (
        input: NewWorkloadIdentity
    ) => Effect.Effect<WorkloadIdentityRecord, StorageFailure, ServiceClients | PlatformSecret>
    readonly update: (
        id: string,
        organizationId: string,
        patch: WorkloadIdentityPatch
    ) => Effect.Effect<
        WorkloadIdentityRecord | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly touchExchange: (
        id: string,
        at: Date
    ) => Effect.Effect<void, StorageFailure, ServiceClients | PlatformSecret>
}

export class WorkloadIdentityStorePort extends Context.Service<
    WorkloadIdentityStorePort,
    WorkloadIdentityStoreReads
>()('bff/WorkloadIdentityStorePort') {}

/**
 * OIDC discovery + JWKS, cached per issuer. The live implementation fetches
 * `<issuer>/.well-known/openid-configuration`, checks the document's issuer is
 * the one asked for, then fetches and caches its `jwks_uri`. Specs substitute a
 * fake keyed by a generated test keypair — no network in tests.
 */
export type WorkloadDiscovery = {
    readonly discover: (
        issuer: string
    ) => Effect.Effect<
        { readonly issuer: string; readonly jwks: Jwks },
        unknown
    >
}

export class WorkloadDiscoveryPort extends Context.Service<
    WorkloadDiscoveryPort,
    WorkloadDiscovery
>()('bff/WorkloadDiscoveryPort') {}

/**
 * Minting a scoped key. The real implementation delegates to the identity
 * service's api-key path (the BFF access module's own route), so the role
 * ceiling, scope labelling and Better Auth storage stay the platform's — this
 * port adds only the workload's name, scope and capped TTL.
 *
 * ── THE SUB-DAY FLOOR (degraded, honestly) ───────────────────────────────────
 * The identity api-key contract floors `expiresInDays` at 1. An exchange asks
 * for `ttlSeconds ≤ 3600`; the identity key itself therefore lives up to a day
 * while the exchange answer promises the capped TTL. Closing that gap needs a
 * sub-day expiry in the identity contract (outside this bundle's ownership);
 * until then the port carries the TTL so the floor is one adapter change away.
 */
export type WorkloadMintInput = {
    readonly name: string
    readonly role: string
    readonly scope:
        | { readonly type: 'platform' }
        | { readonly type: 'project'; readonly projectId: string }
        | {
              readonly type: 'environment'
              readonly projectId: string
              readonly environmentId: string
          }
    readonly ttlSeconds: number
}

export type WorkloadMintResult = {
    readonly key: string
    readonly apiKeyId: string
    readonly role: string
}

export type WorkloadKeyMinter = {
    readonly mint: (
        input: WorkloadMintInput
    ) => Effect.Effect<WorkloadMintResult, unknown, IdentityReadsPort>
}

export class WorkloadMintPort extends Context.Service<
    WorkloadMintPort,
    WorkloadKeyMinter
>()('bff/WorkloadMintPort') {}
