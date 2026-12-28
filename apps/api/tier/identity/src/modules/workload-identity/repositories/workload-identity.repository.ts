import { and, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    IdentityWorkloadIdentity,
    IdentityWorkloadIdentityAnyByIssuerInput,
    IdentityWorkloadIdentityAnyByIssuerOutput,
    IdentityWorkloadIdentityCreateInput,
    IdentityWorkloadIdentityFindByIssuerSubjectInput,
    IdentityWorkloadIdentityFindByIssuerSubjectOutput,
    IdentityWorkloadIdentityFindInput,
    IdentityWorkloadIdentityListInput,
    IdentityWorkloadIdentityListOutput,
    IdentityWorkloadIdentityPatch,
    IdentityWorkloadIdentityTouchInput,
    IdentityWorkloadIdentityTouchOutput,
    IdentityWorkloadIdentityUpdateInput,
} from '@deployer/identity-contracts'
import {
    oidcWorkloadIdentities,
    type OidcWorkloadIdentityRow,
} from '@deployer/schema/global/platform/workload-identity'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

const toIdentity = (
    row: OidcWorkloadIdentityRow
): IdentityWorkloadIdentity => ({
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

const patchColumns = (
    patch: IdentityWorkloadIdentityPatch
): Partial<typeof oidcWorkloadIdentities.$inferInsert> => ({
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

export type WorkloadIdentityRepositoryShape = {
    readonly list: (
        input: IdentityWorkloadIdentityListInput
    ) => Effect.Effect<
        IdentityWorkloadIdentityListOutput,
        StorageFailure,
        DatabasePort
    >
    readonly findById: (
        input: IdentityWorkloadIdentityFindInput
    ) => Effect.Effect<
        IdentityWorkloadIdentity | null,
        StorageFailure,
        DatabasePort
    >
    readonly findByIssuerSubject: (
        input: IdentityWorkloadIdentityFindByIssuerSubjectInput
    ) => Effect.Effect<
        IdentityWorkloadIdentityFindByIssuerSubjectOutput,
        StorageFailure,
        DatabasePort
    >
    readonly anyByIssuer: (
        input: IdentityWorkloadIdentityAnyByIssuerInput
    ) => Effect.Effect<
        IdentityWorkloadIdentityAnyByIssuerOutput,
        StorageFailure,
        DatabasePort
    >
    readonly create: (
        input: IdentityWorkloadIdentityCreateInput
    ) => Effect.Effect<
        IdentityWorkloadIdentity,
        StorageFailure,
        DatabasePort
    >
    readonly update: (
        input: IdentityWorkloadIdentityUpdateInput
    ) => Effect.Effect<
        IdentityWorkloadIdentity | null,
        StorageFailure,
        DatabasePort
    >
    readonly touchExchange: (
        input: IdentityWorkloadIdentityTouchInput
    ) => Effect.Effect<
        IdentityWorkloadIdentityTouchOutput,
        StorageFailure,
        DatabasePort
    >
}

/** Identity owns the `oidc_workload_identities` rows and their exchange bookkeeping. */
export class WorkloadIdentityRepository extends Context.Service<
    WorkloadIdentityRepository,
    WorkloadIdentityRepositoryShape
>()('identity/WorkloadIdentityRepository') {
    static readonly live = class WorkloadIdentityRepositoryImpl implements WorkloadIdentityRepositoryShape {
        list(
            input: IdentityWorkloadIdentityListInput
        ): ReturnType<WorkloadIdentityRepositoryShape['list']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select()
                            .from(oidcWorkloadIdentities)
                            .where(
                                eq(
                                    oidcWorkloadIdentities.organizationId,
                                    input.organizationId
                                )
                            )
                            .orderBy(oidcWorkloadIdentities.name)
                            .limit(200)
                        return { items: rows.map(toIdentity) }
                    })
                )
            })
        }

        findById(
            input: IdentityWorkloadIdentityFindInput
        ): ReturnType<WorkloadIdentityRepositoryShape['findById']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select()
                            .from(oidcWorkloadIdentities)
                            .where(
                                eq(oidcWorkloadIdentities.id, input.id)
                            )
                            .limit(1)
                        return row === undefined ? null : toIdentity(row)
                    })
                )
            })
        }

        findByIssuerSubject(
            input: IdentityWorkloadIdentityFindByIssuerSubjectInput
        ): ReturnType<
            WorkloadIdentityRepositoryShape['findByIssuerSubject']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select()
                            .from(oidcWorkloadIdentities)
                            .where(
                                and(
                                    eq(
                                        oidcWorkloadIdentities.issuer,
                                        input.issuer
                                    ),
                                    eq(
                                        oidcWorkloadIdentities.subject,
                                        input.subject
                                    )
                                )
                            )
                            .limit(8)
                        return { items: rows.map(toIdentity) }
                    })
                )
            })
        }

        anyByIssuer(
            input: IdentityWorkloadIdentityAnyByIssuerInput
        ): ReturnType<WorkloadIdentityRepositoryShape['anyByIssuer']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select({ id: oidcWorkloadIdentities.id })
                            .from(oidcWorkloadIdentities)
                            .where(
                                eq(
                                    oidcWorkloadIdentities.issuer,
                                    input.issuer
                                )
                            )
                            .limit(1)
                        return { exists: rows.length > 0 }
                    })
                )
            })
        }

        create(
            input: IdentityWorkloadIdentityCreateInput
        ): ReturnType<WorkloadIdentityRepositoryShape['create']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .insert(oidcWorkloadIdentities)
                            .values({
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
                            .returning()
                        if (row === undefined) {
                            return yield* Effect.fail(
                                new Error(
                                    'workload identity insert returned no row'
                                )
                            )
                        }
                        return toIdentity(row)
                    })
                )
            })
        }

        update(
            input: IdentityWorkloadIdentityUpdateInput
        ): ReturnType<WorkloadIdentityRepositoryShape['update']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .update(oidcWorkloadIdentities)
                            .set({
                                ...patchColumns(input.patch),
                                updatedAt: new Date(),
                            })
                            .where(
                                and(
                                    eq(oidcWorkloadIdentities.id, input.id),
                                    eq(
                                        oidcWorkloadIdentities.organizationId,
                                        input.organizationId
                                    )
                                )
                            )
                            .returning()
                        return row === undefined ? null : toIdentity(row)
                    })
                )
            })
        }

        touchExchange(
            input: IdentityWorkloadIdentityTouchInput
        ): ReturnType<WorkloadIdentityRepositoryShape['touchExchange']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .update(oidcWorkloadIdentities)
                            .set({
                                lastExchangedAt: input.at,
                                updatedAt: input.at,
                            })
                            .where(
                                eq(oidcWorkloadIdentities.id, input.id)
                            )
                            .returning({
                                id: oidcWorkloadIdentities.id,
                            })
                        return { updated: rows.length > 0 }
                    })
                )
            })
        }
    }
}
