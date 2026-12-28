import { and, eq, inArray } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { user } from '@deployer/schema/global/identity/auth'
import { organizationMember } from '@deployer/schema/global/identity/organization'
import * as identitySchema from '@deployer/schema/service/identity'
import type { IdentityInternalReadsEncryptedColumnKeyCountsOutput } from '@deployer/identity-contracts'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import { storedSecretsReportForSchema } from '@deployer/shared/core/modules/secrets/stored-secrets'

export type OrganizationMembershipInput = {
    readonly organizationId: string
    readonly userId: string
}

export type UserByEmailInput = {
    readonly email: string
}

export type UserNamesByIdsInput = {
    readonly ids: readonly string[]
}

export type UserEmailByIdInput = {
    readonly userId: string
}

export type IdentityInternalReadsRepositoryShape = {
    readonly organizationMembership: (
        input: OrganizationMembershipInput
    ) => Effect.Effect<
        { readonly memberId: string | null },
        StorageFailure,
        DatabasePort
    >
    readonly userByEmail: (
        input: UserByEmailInput
    ) => Effect.Effect<
        { readonly userId: string | null },
        StorageFailure,
        DatabasePort
    >
    readonly userNamesByIds: (
        input: UserNamesByIdsInput
    ) => Effect.Effect<
        { readonly users: { readonly id: string; readonly name: string }[] },
        StorageFailure,
        DatabasePort
    >
    readonly userEmailById: (
        input: UserEmailByIdInput
    ) => Effect.Effect<
        { readonly email: string | null },
        StorageFailure,
        DatabasePort
    >
    readonly encryptedColumnKeyCounts: () => Effect.Effect<
        IdentityInternalReadsEncryptedColumnKeyCountsOutput,
        StorageFailure,
        DatabasePort
    >
}

/**
 * Read-only lookups over identity-owned `organization_member` and `user` rows.
 * Only ids and names are selected; emails are returned only by the explicit
 * email lookups.
 */
export class IdentityInternalReadsRepository extends Context.Service<
    IdentityInternalReadsRepository,
    IdentityInternalReadsRepositoryShape
>()('identity/IdentityInternalReadsRepository') {
    static readonly live = class IdentityInternalReadsRepositoryImpl implements IdentityInternalReadsRepositoryShape {
        organizationMembership(
            input: OrganizationMembershipInput
        ): ReturnType<
            IdentityInternalReadsRepositoryShape['organizationMembership']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select({ id: organizationMember.id })
                            .from(organizationMember)
                            .where(
                                and(
                                    eq(
                                        organizationMember.organizationId,
                                        input.organizationId
                                    ),
                                    eq(
                                        organizationMember.userId,
                                        input.userId
                                    )
                                )
                            )
                            .limit(1)
                        return { memberId: rows[0]?.id ?? null }
                    })
                )
            })
        }

        userByEmail(
            input: UserByEmailInput
        ): ReturnType<IdentityInternalReadsRepositoryShape['userByEmail']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select({ id: user.id })
                            .from(user)
                            .where(eq(user.email, input.email))
                            .limit(1)
                        return { userId: rows[0]?.id ?? null }
                    })
                )
            })
        }

        userNamesByIds(
            input: UserNamesByIdsInput
        ): ReturnType<
            IdentityInternalReadsRepositoryShape['userNamesByIds']
        > {
            if (input.ids.length === 0) {
                return Effect.succeed({ users: [] })
            }
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select({ id: user.id, name: user.name })
                            .from(user)
                            .where(inArray(user.id, [...input.ids]))
                            .limit(500)
                        return { users: rows }
                    })
                )
            })
        }

        userEmailById(
            input: UserEmailByIdInput
        ): ReturnType<
            IdentityInternalReadsRepositoryShape['userEmailById']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select({ email: user.email })
                            .from(user)
                            .where(eq(user.id, input.userId))
                            .limit(1)
                        return { email: rows[0]?.email ?? null }
                    })
                )
            })
        }

        encryptedColumnKeyCounts(): ReturnType<
            IdentityInternalReadsRepositoryShape['encryptedColumnKeyCounts']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const report = yield* storedSecretsReportForSchema(
                    database,
                    identitySchema
                )
                return {
                    columns: report.columns.map((column) => ({
                        table: column.table,
                        column: column.column,
                        byKey: { ...column.byKey },
                    })),
                    totals: { ...report.totals },
                }
            })
        }
    }
}
