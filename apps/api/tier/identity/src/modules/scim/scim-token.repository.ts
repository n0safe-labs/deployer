import { createHash, randomBytes } from 'node:crypto'

import { and, desc, eq, isNull } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    scimTokens,
    type ScimTokenRow,
} from '@deployer/schema/global/identity/scim'

import {
    DatabasePort,
    storage,
    StorageFailure,
    type DatabaseShape,
} from '@deployer/shared/core/modules/database/storage'

import { ScimRepositoryFailure } from './scim.errors'

/** A token row without its digest: the digest never leaves the repository. */
export type ScimTokenRecord = {
    readonly id: string
    readonly name: string
    readonly createdBy: string | null
    readonly createdAt: Date
    readonly lastUsedAt: Date | null
    readonly revokedAt: Date | null
    /** Derived: a token is usable exactly while it has not been revoked. */
    readonly active: boolean
}

/** Hash a SCIM bearer token. The raw value is shown once and never stored. */
export function hashScimToken(token: string): string {
    return createHash('sha256').update(token, 'utf8').digest('hex')
}

/** 32 random bytes, URL-safe. */
export function mintScimToken(): string {
    return `scim_${randomBytes(32).toString('base64url')}`
}

function toRecord(row: ScimTokenRow): ScimTokenRecord {
    return {
        id: row.id,
        name: row.name,
        createdBy: row.createdBy,
        createdAt: row.createdAt,
        lastUsedAt: row.lastUsedAt,
        revokedAt: row.revokedAt,
        active: row.revokedAt === null,
    }
}

function toRepositoryFailure(cause: unknown): ScimRepositoryFailure {
    const underlying = cause instanceof StorageFailure ? cause.cause : cause
    return underlying instanceof ScimRepositoryFailure
        ? underlying
        : new ScimRepositoryFailure({ cause: underlying })
}

/** One Effect query boundary; driver errors become the typed failure. */
function attempt<A, E, R>(
    database: DatabaseShape,
    operation: (db: DatabaseShape['db']) => Effect.Effect<A, E, R>
): Effect.Effect<A, ScimRepositoryFailure, R> {
    return storage(database, operation).pipe(
        Effect.mapError(toRepositoryFailure)
    )
}

export type ScimTokenRepositoryShape = {
    readonly list: () => Effect.Effect<
        ScimTokenRecord[],
        ScimRepositoryFailure,
        DatabasePort
    >
    readonly create: (input: {
        readonly name: string
        readonly tokenHash: string
        readonly createdBy: string
    }) => Effect.Effect<ScimTokenRecord, ScimRepositoryFailure, DatabasePort>
    readonly revoke: (
        id: string
    ) => Effect.Effect<boolean, ScimRepositoryFailure, DatabasePort>
    /** The live token with this digest, or null. A revoked token is never returned. */
    readonly findActiveByHash: (
        tokenHash: string
    ) => Effect.Effect<
        ScimTokenRecord | null,
        ScimRepositoryFailure,
        DatabasePort
    >
    readonly touch: (
        id: string,
        at: Date
    ) => Effect.Effect<void, ScimRepositoryFailure, DatabasePort>
}

export class ScimTokenRepository extends Context.Service<
    ScimTokenRepository,
    ScimTokenRepositoryShape
>()('identity/ScimTokenRepository') {
    static readonly live = class ScimTokenRepositoryImpl implements ScimTokenRepositoryShape {
        list(): ReturnType<ScimTokenRepositoryShape['list']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* attempt(database, (db) =>
                    db
                        .select()
                        .from(scimTokens)
                        .orderBy(desc(scimTokens.createdAt))
                )
                return rows.map(toRecord)
            })
        }

        create(
            input: Parameters<ScimTokenRepositoryShape['create']>[0]
        ): ReturnType<ScimTokenRepositoryShape['create']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* attempt(database, (db) =>
                    db.insert(scimTokens).values(input).returning()
                )
                const row = rows[0]
                if (row === undefined) {
                    return yield* new ScimRepositoryFailure({
                        cause: 'insert returned no row',
                    })
                }
                return toRecord(row)
            })
        }

        revoke(id: string): ReturnType<ScimTokenRepositoryShape['revoke']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* attempt(database, (db) =>
                    db
                        .update(scimTokens)
                        .set({ revokedAt: new Date() })
                        .where(
                            and(
                                eq(scimTokens.id, id),
                                isNull(scimTokens.revokedAt)
                            )
                        )
                        .returning({ id: scimTokens.id })
                )
                return rows.length > 0
            })
        }

        findActiveByHash(
            tokenHash: string
        ): ReturnType<ScimTokenRepositoryShape['findActiveByHash']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* attempt(database, (db) =>
                    db
                        .select()
                        .from(scimTokens)
                        .where(
                            and(
                                eq(scimTokens.tokenHash, tokenHash),
                                isNull(scimTokens.revokedAt)
                            )
                        )
                        .limit(1)
                )
                const row = rows[0]
                return row === undefined ? null : toRecord(row)
            })
        }

        touch(
            id: string,
            at: Date
        ): ReturnType<ScimTokenRepositoryShape['touch']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* attempt(database, (db) =>
                    db
                        .update(scimTokens)
                        .set({ lastUsedAt: at })
                        .where(eq(scimTokens.id, id))
                )
            })
        }
    }
}
