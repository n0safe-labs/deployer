import { Effect } from 'effect'

import {
    identityInternalContract,
    type IdentityWorkloadIdentity,
} from '@deployer/identity-contracts'
import type { EffectServiceClient } from '@deployer/service-client'
import { identityInternalToken } from '@deployer/shared/core/authz/identity-internal-token'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import { ServiceClients } from '@deployer/shared/server'

import type {
    NewWorkloadIdentity,
    WorkloadIdentityPatch,
    WorkloadIdentityRecord,
    WorkloadIdentityStoreReads,
} from './workload-identity.port'

type IdentityInternalClient = EffectServiceClient<
    typeof identityInternalContract
>['raw']

const toRecord = (row: IdentityWorkloadIdentity): WorkloadIdentityRecord => ({
    id: row.id,
    organizationId: row.organizationId,
    issuer: row.issuer,
    subject: row.subject,
    audience: row.audience,
    name: row.name,
    projectId: row.projectId,
    environmentId: row.environmentId,
    serviceId: row.serviceId,
    grantedRole: row.grantedRole,
    allowedScopes: [...row.allowedScopes],
    maxTtlSeconds: row.maxTtlSeconds,
    status: row.status,
    lastExchangedAt: row.lastExchangedAt,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
})

const patchInput = (patch: WorkloadIdentityPatch) => ({
    ...(patch.name === undefined ? {} : { name: patch.name }),
    ...(patch.issuer === undefined ? {} : { issuer: patch.issuer }),
    ...(patch.subject === undefined ? {} : { subject: patch.subject }),
    ...(patch.audience === undefined ? {} : { audience: patch.audience }),
    ...(patch.projectId === undefined ? {} : { projectId: patch.projectId }),
    ...(patch.environmentId === undefined
        ? {}
        : { environmentId: patch.environmentId }),
    ...(patch.serviceId === undefined ? {} : { serviceId: patch.serviceId }),
    ...(patch.grantedRole === undefined
        ? {}
        : { grantedRole: patch.grantedRole }),
    ...(patch.allowedScopes === undefined
        ? {}
        : { allowedScopes: [...patch.allowedScopes] }),
    ...(patch.maxTtlSeconds === undefined
        ? {}
        : { maxTtlSeconds: patch.maxTtlSeconds }),
    ...(patch.status === undefined ? {} : { status: patch.status }),
    ...(patch.expiresAt === undefined
        ? {}
        : { expiresAt: patch.expiresAt }),
    ...(patch.revokedAt === undefined
        ? {}
        : { revokedAt: patch.revokedAt }),
    ...(patch.lastExchangedAt === undefined
        ? {}
        : { lastExchangedAt: patch.lastExchangedAt }),
})

const withIdentity = <A>(
    run: (client: IdentityInternalClient) => Effect.Effect<A, unknown>
): Effect.Effect<A, StorageFailure, ServiceClients | PlatformSecret> =>
    Effect.gen(function* () {
        const clients = yield* ServiceClients
        const token = yield* identityInternalToken({ source: 'svc-bff' })
        const client = clients.systemActorEffectFor(
            'identity',
            identityInternalContract,
            token
        )
        return yield* run(client)
    }).pipe(
        Effect.mapError((cause) =>
            cause instanceof StorageFailure
                ? cause
                : new StorageFailure({ cause })
        )
    )

/**
 * Remote adapter for identity-owned `oidc_workload_identities` rows.
 *
 * The BFF owns the OIDC exchange workflow and screen model; identity owns the
 * rows and answers these operations through its peer-only internal contract.
 */
class WorkloadIdentityRepositoryImpl implements WorkloadIdentityStoreReads {
    list(
        organizationId: string
    ): ReturnType<WorkloadIdentityStoreReads['list']> {
        return withIdentity((client) =>
            client
                .listWorkloadIdentities({ organizationId })
                .pipe(Effect.map((result) => result.items.map(toRecord)))
        )
    }

    findById(id: string): ReturnType<WorkloadIdentityStoreReads['findById']> {
        return withIdentity((client) =>
            client
                .findWorkloadIdentity({ id })
                .pipe(Effect.map((row) => (row === null ? null : toRecord(row))))
        )
    }

    findByIssuerSubject(
        issuer: string,
        subject: string
    ): ReturnType<WorkloadIdentityStoreReads['findByIssuerSubject']> {
        return withIdentity((client) =>
            client
                .findWorkloadIdentitiesByIssuerSubject({ issuer, subject })
                .pipe(Effect.map((result) => result.items.map(toRecord)))
        )
    }

    anyByIssuer(
        issuer: string
    ): ReturnType<WorkloadIdentityStoreReads['anyByIssuer']> {
        return withIdentity((client) =>
            client
                .anyWorkloadIdentityByIssuer({ issuer })
                .pipe(Effect.map((result) => result.exists))
        )
    }

    create(
        input: NewWorkloadIdentity
    ): ReturnType<WorkloadIdentityStoreReads['create']> {
        return withIdentity((client) =>
            client
                .createWorkloadIdentity({
                    organizationId: input.organizationId,
                    issuer: input.issuer,
                    subject: input.subject,
                    audience: input.audience,
                    name: input.name,
                    projectId: input.projectId,
                    environmentId: input.environmentId,
                    serviceId: input.serviceId,
                    grantedRole: input.grantedRole,
                    allowedScopes: [...input.allowedScopes],
                    maxTtlSeconds: input.maxTtlSeconds,
                    expiresAt: input.expiresAt,
                    createdBy: input.createdBy,
                })
                .pipe(Effect.map(toRecord))
        )
    }

    update(
        id: string,
        organizationId: string,
        patch: WorkloadIdentityPatch
    ): ReturnType<WorkloadIdentityStoreReads['update']> {
        return withIdentity((client) =>
            client
                .updateWorkloadIdentity({
                    id,
                    organizationId,
                    patch: patchInput(patch),
                })
                .pipe(Effect.map((row) => (row === null ? null : toRecord(row))))
        )
    }

    touchExchange(
        id: string,
        at: Date
    ): ReturnType<WorkloadIdentityStoreReads['touchExchange']> {
        return withIdentity((client) =>
            client
                .touchWorkloadIdentityExchange({ id, at })
                .pipe(Effect.asVoid)
        )
    }
}

export class WorkloadIdentityRepository {
    static readonly live = WorkloadIdentityRepositoryImpl
}
