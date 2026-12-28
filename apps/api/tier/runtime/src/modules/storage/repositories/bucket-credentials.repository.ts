import { and, desc, eq, ne } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    bucketCredentials,
    type BucketCredentialOrigin,
    type BucketCredentialStatus,
} from '@deployer/schema/global/runtime/bucket-policy'
import type { GlobalDatabase } from '@deployer/shared/core/modules/database/services/global-database.service'
import {
    DatabasePort,
    StorageFailure,
    databaseTransaction,
    storage,
} from '@deployer/shared/core/modules/database/storage'

import { RuntimeConflict } from '../../../core/runtime.errors'

/**
 * A credential-ledger row. There is deliberately no secret field: the sealed
 * material lives on the bucket row and is never selected by this repository.
 */
export type BucketCredentialRecord = {
    readonly id: string
    readonly bucketId: string
    readonly accessKeyId: string
    readonly status: BucketCredentialStatus
    readonly origin: BucketCredentialOrigin
    readonly issuedAt: Date
    readonly expiresAt: Date | null
    readonly revokedAt: Date | null
    readonly issuedBy: string | null
    readonly metadata: Record<string, unknown> | null
    readonly createdAt: Date
}

export type BucketCredentialRotationInput = {
    readonly bucketId: string
    readonly accessKeyId: string
    readonly origin: BucketCredentialOrigin
    readonly issuedAt: Date
    readonly issuedBy: string
}

function wrap<A, E, R>(
    label: string,
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, RuntimeConflict, R> {
    return effect.pipe(
        Effect.catch((cause) =>
            Effect.fail(
                new RuntimeConflict({
                    reason: `${label}: ${cause instanceof Error ? cause.message : String(cause)}`,
                })
            )
        )
    )
}

function toRecord(
    row: typeof bucketCredentials.$inferSelect
): BucketCredentialRecord {
    return {
        id: row.id,
        bucketId: row.bucketId,
        accessKeyId: row.accessKeyId,
        status: row.status,
        origin: row.origin,
        issuedAt: row.issuedAt,
        expiresAt: row.expiresAt ?? null,
        revokedAt: row.revokedAt ?? null,
        issuedBy: row.issuedBy ?? null,
        metadata: row.metadata ?? null,
        createdAt: row.createdAt,
    }
}

export class BucketCredentialRepositoryImpl {
    private use<A, E>(
        run: (db: GlobalDatabase) => Effect.Effect<A, E>
    ): Effect.Effect<A, StorageFailure, DatabasePort> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, run)
        })
    }

    list(bucketId: string) {
        return wrap(
            'Failed to list the bucket credentials',
            this.use((db) =>
                Effect.gen(function* () {
                    const rows = yield* db
                        .select()
                        .from(bucketCredentials)
                        .where(eq(bucketCredentials.bucketId, bucketId))
                        .orderBy(desc(bucketCredentials.issuedAt))
                    return rows.map(toRecord)
                })
            )
        )
    }

    find(bucketId: string, accessKeyId: string) {
        return wrap(
            'Failed to read the bucket credential',
            this.use((db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .select()
                        .from(bucketCredentials)
                        .where(
                            and(
                                eq(bucketCredentials.bucketId, bucketId),
                                eq(bucketCredentials.accessKeyId, accessKeyId)
                            )
                        )
                        .limit(1)
                    return row === undefined ? null : toRecord(row)
                })
            )
        )
    }

    /**
     * Record one rotation: the new key becomes active and every OTHER active
     * row for the bucket is revoked, in one transaction. A rotation that
     * reused the same access key id revives that row instead of failing the
     * unique index.
     */
    recordRotation(input: BucketCredentialRotationInput) {
        return wrap(
            'Failed to record the bucket credential rotation',
            Effect.gen(function* () {
                const database = yield* DatabasePort
                const now = new Date()
                return yield* databaseTransaction(database, (tx) =>
                    Effect.gen(function* () {
                        const [created] = yield* tx
                            .insert(bucketCredentials)
                            .values({
                                bucketId: input.bucketId,
                                accessKeyId: input.accessKeyId,
                                status: 'active',
                                origin: input.origin,
                                issuedAt: input.issuedAt,
                                issuedBy: input.issuedBy,
                                createdAt: now,
                            })
                            .onConflictDoUpdate({
                                target: [
                                    bucketCredentials.bucketId,
                                    bucketCredentials.accessKeyId,
                                ],
                                set: {
                                    status: 'active',
                                    origin: input.origin,
                                    issuedAt: input.issuedAt,
                                    issuedBy: input.issuedBy,
                                    revokedAt: null,
                                },
                            })
                            .returning()
                        if (created === undefined) {
                            return yield* Effect.fail(
                                new StorageFailure({
                                    cause: new Error(
                                        'The rotated bucket credential was not recorded'
                                    ),
                                })
                            )
                        }
                        const revoked = yield* tx
                            .update(bucketCredentials)
                            .set({ status: 'revoked', revokedAt: now })
                            .where(
                                and(
                                    eq(
                                        bucketCredentials.bucketId,
                                        input.bucketId
                                    ),
                                    eq(bucketCredentials.status, 'active'),
                                    ne(
                                        bucketCredentials.accessKeyId,
                                        input.accessKeyId
                                    )
                                )
                            )
                            .returning({ id: bucketCredentials.id })
                        return {
                            created: toRecord(created),
                            revoked: revoked.length,
                        }
                    })
                )
            })
        )
    }

    /**
     * Mark one access key id revoked. Idempotent: an already-revoked row is
     * returned as-is; a missing row returns null so the service can say so.
     */
    revoke(bucketId: string, accessKeyId: string, revokedAt: Date) {
        return wrap(
            'Failed to revoke the bucket credential',
            this.use((db) =>
                Effect.gen(function* () {
                    const [updated] = yield* db
                        .update(bucketCredentials)
                        .set({ status: 'revoked', revokedAt })
                        .where(
                            and(
                                eq(bucketCredentials.bucketId, bucketId),
                                eq(bucketCredentials.accessKeyId, accessKeyId)
                            )
                        )
                        .returning()
                    if (updated !== undefined) return toRecord(updated)
                    const [existing] = yield* db
                        .select()
                        .from(bucketCredentials)
                        .where(
                            and(
                                eq(bucketCredentials.bucketId, bucketId),
                                eq(bucketCredentials.accessKeyId, accessKeyId)
                            )
                        )
                        .limit(1)
                    return existing === undefined ? null : toRecord(existing)
                })
            )
        )
    }
}

export type BucketCredentialRepositoryShape = Pick<
    BucketCredentialRepositoryImpl,
    'list' | 'find' | 'recordRotation' | 'revoke'
>

export class BucketCredentialRepository extends Context.Service<
    BucketCredentialRepository,
    BucketCredentialRepositoryShape
>()('runtime/BucketCredentialRepository') {
    static readonly live: BucketCredentialRepositoryShape =
        new BucketCredentialRepositoryImpl()
}
