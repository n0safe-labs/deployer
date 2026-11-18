import { and, desc, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    apikey,
    roles,
} from '@deployer/nest-schema/global/identity/index'

import { DatabasePort } from '@identity/core/database/database.port'

import { ApiKeyRepositoryFailure } from './api-key.errors'
import {
    credentialRoleOf,
    scopesOfStatement,
} from './api-key.utils'

/** One key, as a read shows it. Never the secret: the table only holds its digest. */
export type ApiKeyRow = {
    readonly id: string
    readonly name: string
    readonly start: string | null
    /** The capability ceiling. `legacy` marks a row minted before ceilings existed (disabled by migration). */
    readonly role: string
    readonly permissions: string[]
    readonly expiresAt: Date | null
    readonly createdAt: Date
    readonly lastUsedAt: Date | null
    readonly enabled: boolean
}

export type ApiKeyRepositoryShape = {
    readonly list: (
        ownerId: string
    ) => Effect.Effect<ApiKeyRow[], ApiKeyRepositoryFailure, DatabasePort>
    /** Delete one of the owner's keys. `missing` covers another account's id, so a probe learns nothing. */
    readonly remove: (
        id: string,
        ownerId: string
    ) => Effect.Effect<
        'deleted' | 'missing',
        ApiKeyRepositoryFailure,
        DatabasePort
    >
    /** The platform role a key will be capped to, with its current permissions. */
    readonly findPlatformRole: (name: string) => Effect.Effect<
        { readonly rank: number; readonly permissions: string[] } | null,
        ApiKeyRepositoryFailure,
        DatabasePort
    >
}

function metadataOf(raw: string | null): unknown {
    if (raw === null) return null
    try {
        return JSON.parse(raw) as unknown
    } catch {
        return null
    }
}

function toRow(row: typeof apikey.$inferSelect): ApiKeyRow {
    return {
        id: row.id,
        name: row.name ?? 'API key',
        start: row.start,
        role: credentialRoleOf(metadataOf(row.metadata)) ?? 'legacy',
        permissions: scopesOfStatement(
            row.permissions === null ? null : metadataOf(row.permissions)
        ),
        expiresAt: row.expiresAt,
        createdAt: row.createdAt,
        lastUsedAt: row.lastRequest,
        enabled: row.enabled ?? true,
    }
}

function attempt<T>(
    operation: () => Promise<T>
): Effect.Effect<T, ApiKeyRepositoryFailure> {
    return Effect.tryPromise({
        try: operation,
        catch: (cause) => new ApiKeyRepositoryFailure({ cause }),
    })
}

/** The `apikey` rows belonging to one account. The database handle is yielded inside each method (`useClass`). */
export class ApiKeyRepository extends Context.Service<
    ApiKeyRepository,
    ApiKeyRepositoryShape
>()('identity/ApiKeyRepository') {
    static readonly live = class ApiKeyRepositoryImpl implements ApiKeyRepositoryShape {
        list(
            ownerId: string
        ): ReturnType<ApiKeyRepositoryShape['list']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const rows = await db
                        .select()
                        .from(apikey)
                        .where(eq(apikey.referenceId, ownerId))
                        .orderBy(desc(apikey.createdAt))
                    return rows.map(toRow)
                })
            })
        }

        remove(
            id: string,
            ownerId: string
        ): ReturnType<ApiKeyRepositoryShape['remove']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const removed = await db
                        .delete(apikey)
                        .where(
                            and(
                                eq(apikey.id, id),
                                eq(apikey.referenceId, ownerId)
                            )
                        )
                        .returning({ id: apikey.id })
                    return removed.length > 0
                        ? ('deleted' as const)
                        : ('missing' as const)
                })
            })
        }

        findPlatformRole(
            name: string
        ): ReturnType<ApiKeyRepositoryShape['findPlatformRole']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const rows = await db
                        .select({
                            rank: roles.rank,
                            permissions: roles.permissions,
                        })
                        .from(roles)
                        .where(
                            and(
                                eq(roles.name, name),
                                eq(roles.scope, 'platform')
                            )
                        )
                        .limit(1)
                    const row = rows[0]
                    return row === undefined
                        ? null
                        : {
                              rank: row.rank,
                              permissions: [...row.permissions],
                          }
                })
            })
        }
    }
}
