import { eq, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    bucketPolicies,
    type BucketPolicyStatus,
    type BucketVisibility,
} from '@deployer/schema/global/runtime/bucket-policy'

import type { GlobalDatabase } from '@deployer/shared/core/modules/database/services/global-database.service'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import { RuntimeConflict } from '../../../core/runtime.errors'

/**
 * A policy row as the service reads it. `id`/timestamps stay in the database;
 * the view carries the bucket, the document and the apply state.
 */
export type BucketPolicyRecord = {
    readonly bucketId: string
    readonly visibility: BucketVisibility
    readonly policy: Record<string, unknown> | null
    readonly status: BucketPolicyStatus
    readonly version: number
    readonly lastError: string | null
    readonly appliedAt: Date | null
    readonly appliedBy: string | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type BucketPolicyAppliedInput = {
    readonly bucketId: string
    readonly visibility: BucketVisibility
    readonly policy: Record<string, unknown> | null
    readonly appliedAt: Date
    readonly appliedBy: string
}

export type BucketPolicyFailureInput = {
    readonly bucketId: string
    readonly visibility: BucketVisibility
    readonly policy: Record<string, unknown> | null
    readonly lastError: string
}

export type BucketPolicyRemovedInput = {
    readonly bucketId: string
    readonly appliedAt: Date
    readonly appliedBy: string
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

function toRecord(row: typeof bucketPolicies.$inferSelect): BucketPolicyRecord {
    return {
        bucketId: row.bucketId,
        visibility: row.visibility,
        policy: row.policy ?? null,
        status: row.status,
        version: row.version,
        lastError: row.lastError ?? null,
        appliedAt: row.appliedAt ?? null,
        appliedBy: row.appliedBy ?? null,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

export class BucketPolicyRepositoryImpl {
    private use<A, E>(
        run: (db: GlobalDatabase) => Effect.Effect<A, E>
    ): Effect.Effect<A, StorageFailure, DatabasePort> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, run)
        })
    }

    findByBucketId(bucketId: string) {
        return wrap(
            'Failed to read the bucket access policy',
            this.use((db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .select()
                        .from(bucketPolicies)
                        .where(eq(bucketPolicies.bucketId, bucketId))
                        .limit(1)
                    return row === undefined ? null : toRecord(row)
                })
            )
        )
    }

    /**
     * Record an ACCEPTED apply. The version advances atomically, so two
     * concurrent applies cannot both claim `version N`.
     */
    recordApplied(input: BucketPolicyAppliedInput) {
        return wrap(
            'Failed to record the applied bucket access policy',
            Effect.gen({ self: this }, function* () {
                const now = new Date()
                const inserted = yield* this.use((db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .insert(bucketPolicies)
                            .values({
                                bucketId: input.bucketId,
                                visibility: input.visibility,
                                policy: input.policy,
                                status: 'applied',
                                version: 1,
                                appliedAt: input.appliedAt,
                                appliedBy: input.appliedBy,
                                createdAt: now,
                                updatedAt: now,
                            })
                            .onConflictDoUpdate({
                                target: bucketPolicies.bucketId,
                                set: {
                                    visibility: input.visibility,
                                    policy: input.policy,
                                    status: 'applied',
                                    version: sql`${bucketPolicies.version} + 1`,
                                    lastError: null,
                                    appliedAt: input.appliedAt,
                                    appliedBy: input.appliedBy,
                                    updatedAt: now,
                                },
                            })
                            .returning()
                        return row ?? null
                    })
                )
                if (inserted === null) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: 'The bucket access policy row was not recorded',
                        })
                    )
                }
                return toRecord(inserted)
            })
        )
    }

    /**
     * Record a REFUSED apply. The attempted document and visibility stay
     * visible, `status` is `failed`, and the version does not move: nothing
     * changed on the backend.
     */
    recordFailure(input: BucketPolicyFailureInput) {
        return wrap(
            'Failed to record the refused bucket access policy',
            Effect.gen({ self: this }, function* () {
                const now = new Date()
                const inserted = yield* this.use((db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .insert(bucketPolicies)
                            .values({
                                bucketId: input.bucketId,
                                visibility: input.visibility,
                                policy: input.policy,
                                status: 'failed',
                                version: 0,
                                lastError: input.lastError,
                                createdAt: now,
                                updatedAt: now,
                            })
                            .onConflictDoUpdate({
                                target: bucketPolicies.bucketId,
                                set: {
                                    visibility: input.visibility,
                                    policy: input.policy,
                                    status: 'failed',
                                    lastError: input.lastError,
                                    updatedAt: now,
                                },
                            })
                            .returning()
                        return row ?? null
                    })
                )
                if (inserted === null) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: 'The refused bucket access policy row was not recorded',
                        })
                    )
                }
                return toRecord(inserted)
            })
        )
    }

    /**
     * Record an ACCEPTED removal. The row is kept with its document cleared;
     * `status: removed` plus the version advance are the history, and no stale
     * document is served after removal. The version advance also makes a stale
     * read detectable.
     */
    recordRemoved(input: BucketPolicyRemovedInput) {
        return wrap(
            'Failed to record the removed bucket access policy',
            Effect.gen({ self: this }, function* () {
                const now = new Date()
                const inserted = yield* this.use((db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .insert(bucketPolicies)
                            .values({
                                bucketId: input.bucketId,
                                visibility: 'private',
                                policy: null,
                                status: 'removed',
                                version: 1,
                                appliedAt: input.appliedAt,
                                appliedBy: input.appliedBy,
                                createdAt: now,
                                updatedAt: now,
                            })
                            .onConflictDoUpdate({
                                target: bucketPolicies.bucketId,
                                set: {
                                    visibility: 'private',
                                    policy: null,
                                    status: 'removed',
                                    version: sql`${bucketPolicies.version} + 1`,
                                    lastError: null,
                                    appliedAt: input.appliedAt,
                                    appliedBy: input.appliedBy,
                                    updatedAt: now,
                                },
                            })
                            .returning()
                        return row ?? null
                    })
                )
                if (inserted === null) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: 'The removed bucket access policy row was not recorded',
                        })
                    )
                }
                return toRecord(inserted)
            })
        )
    }
}

export type BucketPolicyRepositoryShape = Pick<
    BucketPolicyRepositoryImpl,
    'findByBucketId' | 'recordApplied' | 'recordFailure' | 'recordRemoved'
>

export class BucketPolicyRepository extends Context.Service<
    BucketPolicyRepository,
    BucketPolicyRepositoryShape
>()('runtime/BucketPolicyRepository') {
    static readonly live: BucketPolicyRepositoryShape =
        new BucketPolicyRepositoryImpl()
}
