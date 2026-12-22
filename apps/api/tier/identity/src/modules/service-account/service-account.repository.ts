import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import {
    serviceAccountMemberships,
    serviceAccounts,
    serviceAccountTokens,
} from '@deployer/schema/global/identity/index'
import { projects } from '@deployer/schema/global/project/deployment'
import { environments } from '@deployer/schema/global/project/environment'
import { groups } from '@deployer/schema/global/project/group'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ServiceAccountRepositoryFailure } from './service-account.errors'

import type {
    NormalizedMembership,
    ServiceAccountScopeType,
} from './service-account.rules'

export type ServiceAccountRecord = {
    readonly id: string
    readonly organizationId: string
    readonly name: string
    readonly description: string | null
    readonly role: string
    readonly status: 'active' | 'revoked'
    readonly createdBy: string | null
    readonly expiresAt: Date | null
    readonly revokedAt: Date | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type ServiceAccountMembershipRecord = {
    readonly id: string
    readonly serviceAccountId: string
    readonly scopeType: ServiceAccountScopeType
    readonly scopeId: string
    readonly role: string
    readonly createdAt: Date
}

/** Token metadata for reads. The digest is deliberately absent from this shape. */
export type ServiceAccountTokenRecord = {
    readonly id: string
    readonly serviceAccountId: string
    readonly name: string | null
    readonly tokenPrefix: string
    readonly role: string
    readonly expiresAt: Date
    readonly rotatedFromId: string | null
    readonly rotatedToId: string | null
    readonly revokedAt: Date | null
    readonly lastUsedAt: Date | null
    readonly createdBy: string | null
    readonly createdAt: Date
}

export type NewServiceAccountToken = {
    readonly name: string | null
    readonly tokenPrefix: string
    /** SHA-256 hex digest only; the raw token never reaches this repository. */
    readonly tokenHash: string
    readonly role: string
    readonly expiresAt: Date
    readonly rotatedFromId: string | null
    readonly createdBy: string | null
}

export type InsertServiceAccountInput = {
    readonly organizationId: string
    readonly name: string
    readonly description: string | null
    readonly role: string
    readonly createdBy: string | null
    readonly expiresAt: Date | null
    readonly memberships: readonly NormalizedMembership[]
}

export type RotateServiceAccountTokenInput = {
    readonly organizationId: string
    readonly accountId: string
    readonly tokenId: string
    readonly overlapEndsAt: Date
    readonly replacement: NewServiceAccountToken
}

export type ServiceAccountRepositoryShape = {
    readonly listAccounts: (
        organizationId: string
    ) => Effect.Effect<
        ServiceAccountRecord[],
        ServiceAccountRepositoryFailure,
        DatabasePort
    >
    readonly findAccount: (
        organizationId: string,
        accountId: string
    ) => Effect.Effect<
        ServiceAccountRecord | null,
        ServiceAccountRepositoryFailure,
        DatabasePort
    >
    readonly listMemberships: (
        organizationId: string,
        accountId: string
    ) => Effect.Effect<
        ServiceAccountMembershipRecord[],
        ServiceAccountRepositoryFailure,
        DatabasePort
    >
    readonly listTokens: (
        organizationId: string,
        accountId: string
    ) => Effect.Effect<
        ServiceAccountTokenRecord[],
        ServiceAccountRepositoryFailure,
        DatabasePort
    >
    readonly findToken: (
        organizationId: string,
        accountId: string,
        tokenId: string
    ) => Effect.Effect<
        ServiceAccountTokenRecord | null,
        ServiceAccountRepositoryFailure,
        DatabasePort
    >
    /** Null when the live (organizationId, name) pair already exists. */
    readonly insertAccount: (
        input: InsertServiceAccountInput
    ) => Effect.Effect<
        ServiceAccountRecord | null,
        ServiceAccountRepositoryFailure,
        DatabasePort
    >
    readonly insertToken: (
        organizationId: string,
        accountId: string,
        token: NewServiceAccountToken
    ) => Effect.Effect<
        ServiceAccountTokenRecord | null,
        ServiceAccountRepositoryFailure,
        DatabasePort
    >
    /** Revoke the account and every still-active token in one transaction. */
    readonly revokeAccount: (
        organizationId: string,
        accountId: string,
        revokedAt: Date
    ) => Effect.Effect<
        ServiceAccountRecord | null,
        ServiceAccountRepositoryFailure,
        DatabasePort
    >
    readonly revokeToken: (
        organizationId: string,
        accountId: string,
        tokenId: string,
        revokedAt: Date
    ) => Effect.Effect<
        ServiceAccountTokenRecord | null,
        ServiceAccountRepositoryFailure,
        DatabasePort
    >
    /** Mint the replacement and cap the old token's expiry to the overlap end atomically. */
    readonly rotateToken: (
        input: RotateServiceAccountTokenInput
    ) => Effect.Effect<
        {
            readonly rotated: ServiceAccountTokenRecord
            readonly issued: ServiceAccountTokenRecord
        } | null,
        ServiceAccountRepositoryFailure,
        DatabasePort
    >
    /** True only when the scope target exists inside the same organization. */
    readonly scopeTargetExists: (
        organizationId: string,
        scopeType: ServiceAccountScopeType,
        scopeId: string
    ) => Effect.Effect<boolean, ServiceAccountRepositoryFailure, DatabasePort>
}

function attempt<T>(
    operation: (signal: AbortSignal) => Promise<T>
): Effect.Effect<T, ServiceAccountRepositoryFailure> {
    return fromAbortable(
        operation,
        (cause) => new ServiceAccountRepositoryFailure({ cause })
    )
}

function isUniqueViolation(cause: unknown): boolean {
    if (typeof cause !== 'object' || cause === null) return false
    const record = cause as Record<string, unknown>
    const code = record.code
    const message = record.message
    return (
        code === '23505' ||
        code === 'SQLITE_CONSTRAINT_UNIQUE' ||
        (typeof message === 'string' &&
            message.includes('UNIQUE constraint failed'))
    )
}

function toAccount(
    row: typeof serviceAccounts.$inferSelect
): ServiceAccountRecord {
    return {
        id: row.id,
        organizationId: row.organizationId,
        name: row.name,
        description: row.description,
        role: row.role,
        status: row.status === 'revoked' ? 'revoked' : 'active',
        createdBy: row.createdBy,
        expiresAt: row.expiresAt,
        revokedAt: row.revokedAt,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function toMembership(
    row: typeof serviceAccountMemberships.$inferSelect
): ServiceAccountMembershipRecord {
    return {
        id: row.id,
        serviceAccountId: row.serviceAccountId,
        scopeType: row.scopeType as ServiceAccountScopeType,
        scopeId: row.scopeId,
        role: row.role,
        createdAt: row.createdAt,
    }
}

function toToken(
    row: typeof serviceAccountTokens.$inferSelect,
    rotatedToId: string | null
): ServiceAccountTokenRecord {
    return {
        id: row.id,
        serviceAccountId: row.serviceAccountId,
        name: row.name,
        tokenPrefix: row.tokenPrefix,
        role: row.role,
        expiresAt: row.expiresAt,
        rotatedFromId: row.rotatedFromId,
        rotatedToId,
        revokedAt: row.revokedAt,
        lastUsedAt: row.lastUsedAt,
        createdBy: row.createdBy,
        createdAt: row.createdAt,
    }
}

function rotatedToIdsOf(
    rows: readonly (typeof serviceAccountTokens.$inferSelect)[]
): Map<string, string> {
    const successors = new Map<string, string>()
    for (const row of rows) {
        if (row.rotatedFromId !== null && !successors.has(row.rotatedFromId)) {
            successors.set(row.rotatedFromId, row.id)
        }
    }
    return successors
}

export class ServiceAccountRepository extends Context.Service<
    ServiceAccountRepository,
    ServiceAccountRepositoryShape
>()('identity/ServiceAccountRepository') {
    static readonly live = class ServiceAccountRepositoryImpl implements ServiceAccountRepositoryShape {
        listAccounts(
            organizationId: string
        ): ReturnType<ServiceAccountRepositoryShape['listAccounts']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const rows = await db
                        .select()
                        .from(serviceAccounts)
                        .where(
                            eq(serviceAccounts.organizationId, organizationId)
                        )
                        .orderBy(desc(serviceAccounts.createdAt))
                    return rows.map(toAccount)
                })
            })
        }

        findAccount(
            organizationId: string,
            accountId: string
        ): ReturnType<ServiceAccountRepositoryShape['findAccount']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const rows = await db
                        .select()
                        .from(serviceAccounts)
                        .where(
                            and(
                                eq(
                                    serviceAccounts.organizationId,
                                    organizationId
                                ),
                                eq(serviceAccounts.id, accountId)
                            )
                        )
                        .limit(1)
                    const row = rows[0]
                    return row === undefined ? null : toAccount(row)
                })
            })
        }

        listMemberships(
            organizationId: string,
            accountId: string
        ): ReturnType<ServiceAccountRepositoryShape['listMemberships']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const rows = await db
                        .select({ membership: serviceAccountMemberships })
                        .from(serviceAccountMemberships)
                        .innerJoin(
                            serviceAccounts,
                            eq(
                                serviceAccounts.id,
                                serviceAccountMemberships.serviceAccountId
                            )
                        )
                        .where(
                            and(
                                eq(
                                    serviceAccountMemberships.serviceAccountId,
                                    accountId
                                ),
                                eq(
                                    serviceAccounts.organizationId,
                                    organizationId
                                )
                            )
                        )
                        .orderBy(asc(serviceAccountMemberships.createdAt))
                    return rows.map((row) => toMembership(row.membership))
                })
            })
        }

        listTokens(
            organizationId: string,
            accountId: string
        ): ReturnType<ServiceAccountRepositoryShape['listTokens']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const rows = await db
                        .select({ token: serviceAccountTokens })
                        .from(serviceAccountTokens)
                        .innerJoin(
                            serviceAccounts,
                            eq(
                                serviceAccounts.id,
                                serviceAccountTokens.serviceAccountId
                            )
                        )
                        .where(
                            and(
                                eq(
                                    serviceAccountTokens.serviceAccountId,
                                    accountId
                                ),
                                eq(
                                    serviceAccounts.organizationId,
                                    organizationId
                                )
                            )
                        )
                        .orderBy(asc(serviceAccountTokens.createdAt))
                    const tokens = rows.map((row) => row.token)
                    const successors = rotatedToIdsOf(tokens)
                    return tokens.map((token) =>
                        toToken(token, successors.get(token.id) ?? null)
                    )
                })
            })
        }

        findToken(
            organizationId: string,
            accountId: string,
            tokenId: string
        ): ReturnType<ServiceAccountRepositoryShape['findToken']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const rows = await db
                        .select({ token: serviceAccountTokens })
                        .from(serviceAccountTokens)
                        .innerJoin(
                            serviceAccounts,
                            eq(
                                serviceAccounts.id,
                                serviceAccountTokens.serviceAccountId
                            )
                        )
                        .where(
                            and(
                                eq(serviceAccountTokens.id, tokenId),
                                eq(
                                    serviceAccountTokens.serviceAccountId,
                                    accountId
                                ),
                                eq(
                                    serviceAccounts.organizationId,
                                    organizationId
                                )
                            )
                        )
                        .limit(1)
                    const row = rows[0]
                    if (row === undefined) return null
                    const successors = await db
                        .select({ id: serviceAccountTokens.id })
                        .from(serviceAccountTokens)
                        .where(
                            eq(serviceAccountTokens.rotatedFromId, row.token.id)
                        )
                        .limit(1)
                    return toToken(row.token, successors[0]?.id ?? null)
                })
            })
        }

        insertAccount(
            input: InsertServiceAccountInput
        ): ReturnType<ServiceAccountRepositoryShape['insertAccount']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    try {
                        return await db.transaction(async (tx) => {
                            const inserted = await tx
                                .insert(serviceAccounts)
                                .values({
                                    organizationId: input.organizationId,
                                    name: input.name,
                                    description: input.description,
                                    role: input.role,
                                    status: 'active',
                                    createdBy: input.createdBy,
                                    expiresAt: input.expiresAt,
                                })
                                .returning()
                            const row = inserted[0]
                            if (row === undefined) {
                                throw new Error(
                                    'insert into service_accounts returned no row'
                                )
                            }
                            if (input.memberships.length > 0) {
                                await tx
                                    .insert(serviceAccountMemberships)
                                    .values(
                                        input.memberships.map((membership) => ({
                                            serviceAccountId: row.id,
                                            scopeType: membership.scopeType,
                                            scopeId: membership.scopeId,
                                            role: membership.role,
                                        }))
                                    )
                            }
                            return toAccount(row)
                        })
                    } catch (cause) {
                        if (isUniqueViolation(cause)) return null
                        throw cause
                    }
                })
            })
        }

        insertToken(
            organizationId: string,
            accountId: string,
            token: NewServiceAccountToken
        ): ReturnType<ServiceAccountRepositoryShape['insertToken']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () =>
                    db.transaction(async (tx) => {
                        const account = await tx
                            .select({ id: serviceAccounts.id })
                            .from(serviceAccounts)
                            .where(
                                and(
                                    eq(
                                        serviceAccounts.organizationId,
                                        organizationId
                                    ),
                                    eq(serviceAccounts.id, accountId)
                                )
                            )
                            .limit(1)
                        if (account[0] === undefined) return null
                        const inserted = await tx
                            .insert(serviceAccountTokens)
                            .values({
                                serviceAccountId: accountId,
                                name: token.name,
                                tokenPrefix: token.tokenPrefix,
                                tokenHash: token.tokenHash,
                                role: token.role,
                                expiresAt: token.expiresAt,
                                rotatedFromId: token.rotatedFromId,
                                createdBy: token.createdBy,
                            })
                            .returning()
                        const row = inserted[0]
                        if (row === undefined) {
                            throw new Error(
                                'insert into service_account_tokens returned no row'
                            )
                        }
                        return toToken(row, null)
                    })
                )
            })
        }

        revokeAccount(
            organizationId: string,
            accountId: string,
            revokedAt: Date
        ): ReturnType<ServiceAccountRepositoryShape['revokeAccount']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () =>
                    db.transaction(async (tx) => {
                        const updated = await tx
                            .update(serviceAccounts)
                            .set({
                                status: 'revoked',
                                revokedAt,
                                updatedAt: revokedAt,
                            })
                            .where(
                                and(
                                    eq(
                                        serviceAccounts.organizationId,
                                        organizationId
                                    ),
                                    eq(serviceAccounts.id, accountId),
                                    isNull(serviceAccounts.revokedAt)
                                )
                            )
                            .returning()
                        const row = updated[0]
                        if (row === undefined) return null
                        await tx
                            .update(serviceAccountTokens)
                            .set({ revokedAt })
                            .where(
                                and(
                                    eq(
                                        serviceAccountTokens.serviceAccountId,
                                        accountId
                                    ),
                                    isNull(serviceAccountTokens.revokedAt)
                                )
                            )
                        return toAccount(row)
                    })
                )
            })
        }

        revokeToken(
            organizationId: string,
            accountId: string,
            tokenId: string,
            revokedAt: Date
        ): ReturnType<ServiceAccountRepositoryShape['revokeToken']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () =>
                    db.transaction(async (tx) => {
                        const scoped = await tx
                            .select({ id: serviceAccounts.id })
                            .from(serviceAccounts)
                            .where(
                                and(
                                    eq(
                                        serviceAccounts.organizationId,
                                        organizationId
                                    ),
                                    eq(serviceAccounts.id, accountId)
                                )
                            )
                            .limit(1)
                        if (scoped[0] === undefined) return null
                        const updated = await tx
                            .update(serviceAccountTokens)
                            .set({ revokedAt })
                            .where(
                                and(
                                    eq(serviceAccountTokens.id, tokenId),
                                    eq(
                                        serviceAccountTokens.serviceAccountId,
                                        accountId
                                    ),
                                    isNull(serviceAccountTokens.revokedAt)
                                )
                            )
                            .returning()
                        const row = updated[0]
                        if (row === undefined) return null
                        const successors = await tx
                            .select({ id: serviceAccountTokens.id })
                            .from(serviceAccountTokens)
                            .where(
                                eq(serviceAccountTokens.rotatedFromId, tokenId)
                            )
                            .limit(1)
                        return toToken(row, successors[0]?.id ?? null)
                    })
                )
            })
        }

        rotateToken(
            input: RotateServiceAccountTokenInput
        ): ReturnType<ServiceAccountRepositoryShape['rotateToken']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () =>
                    db.transaction(async (tx) => {
                        const scoped = await tx
                            .select({ token: serviceAccountTokens })
                            .from(serviceAccountTokens)
                            .innerJoin(
                                serviceAccounts,
                                eq(
                                    serviceAccounts.id,
                                    serviceAccountTokens.serviceAccountId
                                )
                            )
                            .where(
                                and(
                                    eq(serviceAccountTokens.id, input.tokenId),
                                    eq(
                                        serviceAccountTokens.serviceAccountId,
                                        input.accountId
                                    ),
                                    eq(
                                        serviceAccounts.organizationId,
                                        input.organizationId
                                    )
                                )
                            )
                            .limit(1)
                        if (scoped[0] === undefined) return null
                        const updated = await tx
                            .update(serviceAccountTokens)
                            .set({ expiresAt: input.overlapEndsAt })
                            .where(
                                and(
                                    eq(serviceAccountTokens.id, input.tokenId),
                                    eq(
                                        serviceAccountTokens.serviceAccountId,
                                        input.accountId
                                    ),
                                    isNull(serviceAccountTokens.revokedAt)
                                )
                            )
                            .returning()
                        const rotatedRow = updated[0]
                        if (rotatedRow === undefined) return null
                        const inserted = await tx
                            .insert(serviceAccountTokens)
                            .values({
                                serviceAccountId: input.accountId,
                                name: input.replacement.name,
                                tokenPrefix: input.replacement.tokenPrefix,
                                tokenHash: input.replacement.tokenHash,
                                role: input.replacement.role,
                                expiresAt: input.replacement.expiresAt,
                                rotatedFromId: input.tokenId,
                                createdBy: input.replacement.createdBy,
                            })
                            .returning()
                        const issuedRow = inserted[0]
                        if (issuedRow === undefined) {
                            throw new Error(
                                'insert into service_account_tokens returned no row'
                            )
                        }
                        return {
                            rotated: toToken(rotatedRow, issuedRow.id),
                            issued: toToken(issuedRow, null),
                        }
                    })
                )
            })
        }

        scopeTargetExists(
            organizationId: string,
            scopeType: ServiceAccountScopeType,
            scopeId: string
        ): ReturnType<ServiceAccountRepositoryShape['scopeTargetExists']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    if (scopeType === 'project') {
                        const rows = await db
                            .select({ id: projects.id })
                            .from(projects)
                            .where(
                                and(
                                    eq(projects.organizationId, organizationId),
                                    sql`cast(${projects.id} as text) = ${scopeId}`
                                )
                            )
                            .limit(1)
                        return rows.length > 0
                    }
                    if (scopeType === 'environment') {
                        const rows = await db
                            .select({ id: environments.id })
                            .from(environments)
                            .where(
                                and(
                                    eq(
                                        environments.organizationId,
                                        organizationId
                                    ),
                                    sql`cast(${environments.id} as text) = ${scopeId}`
                                )
                            )
                            .limit(1)
                        return rows.length > 0
                    }
                    const rows = await db
                        .select({ id: groups.id })
                        .from(groups)
                        .where(
                            and(
                                eq(groups.organizationId, organizationId),
                                sql`cast(${groups.id} as text) = ${scopeId}`
                            )
                        )
                        .limit(1)
                    return rows.length > 0
                })
            })
        }
    }
}
