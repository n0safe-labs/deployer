import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm'
import { Effect } from 'effect'

import {
    replicaSingletonFences,
    type ReplicaSingletonFenceRow,
} from '@deployer/schema/global/platform/replica-singleton-fence'
import {
    storage,
    type DatabaseShape,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

export type SingletonDutyFenceGrant = {
    readonly id: string
    readonly duty: string
    readonly holderId: string
    readonly epoch: number
    readonly acquiredAt: Date
    readonly expiresAt: Date
    readonly releasedAt: Date | null
}

export type SingletonDutyFenceAcquireInput = {
    readonly duty: string
    readonly holderId: string
    readonly now: Date
    readonly ttlMs: number
}

export type SingletonDutyFenceRenewInput = {
    readonly duty: string
    readonly holderId: string
    readonly epoch: number
    readonly now: Date
    readonly ttlMs: number
}

export type SingletonDutyFenceReleaseInput = {
    readonly duty: string
    readonly holderId: string
    readonly epoch: number
    readonly now: Date
}

export type SingletonDutyFenceRecordInput = {
    readonly duty: string
    readonly holderId: string
    readonly epoch: number
    readonly now: Date
    readonly ttlMs: number
}

/**
 * Persisted singleton-duty fence operations.
 *
 * `acquire` is the only operation that advances the epoch: a new term always
 * receives `max(epoch) + 1`, so `(duty, epoch)` can never collide. `recordFence`
 * validates that the given epoch is still the active unreleased leader before a
 * guarded write proceeds. Both are fenced by the caller's epoch, not by a
 * process-local boolean.
 */
export type SingletonDutyFenceRepositoryShape = {
    readonly acquire: (
        input: SingletonDutyFenceAcquireInput
    ) => Effect.Effect<SingletonDutyFenceGrant | null, StorageFailure>
    readonly renew: (
        input: SingletonDutyFenceRenewInput
    ) => Effect.Effect<SingletonDutyFenceGrant | null, StorageFailure>
    readonly release: (
        input: SingletonDutyFenceReleaseInput
    ) => Effect.Effect<void, StorageFailure>
    readonly recordFence: (
        input: SingletonDutyFenceRecordInput
    ) => Effect.Effect<SingletonDutyFenceGrant | null, StorageFailure>
}

function grantOf(row: ReplicaSingletonFenceRow): SingletonDutyFenceGrant {
    return {
        id: row.id,
        duty: row.duty,
        holderId: row.holderId,
        epoch: row.epoch,
        acquiredAt: row.acquiredAt,
        expiresAt: row.expiresAt,
        releasedAt: row.releasedAt,
    }
}

function expiry(now: Date, ttlMs: number): Date {
    return new Date(now.getTime() + Math.max(1, Math.trunc(ttlMs)))
}

/**
 * Drizzle repository over `replica_singleton_fences`.
 *
 * The DB handle is injected as `{ db }` so a spec can replace it with a fake
 * repository shape; the SQL follows the schema package's migration 0398.
 */
export class DrizzleSingletonDutyFenceRepository implements SingletonDutyFenceRepositoryShape {
    constructor(private readonly database: DatabaseShape) {}

    acquire(
        input: SingletonDutyFenceAcquireInput
    ): ReturnType<SingletonDutyFenceRepositoryShape['acquire']> {
        const database = this.database
        return storage(database, (db) =>
            db.transaction<SingletonDutyFenceGrant | null>(async (tx) => {
                // Serialise acquisition for one duty without relying on a row lock:
                // the first acquisition of a duty has no row to lock yet.
                await tx.execute(
                    sql`SELECT pg_advisory_xact_lock(hashtext(${`replica_fence:${input.duty}`}))`
                )
                const activeRows = await tx
                    .select()
                    .from(replicaSingletonFences)
                    .where(
                        and(
                            eq(replicaSingletonFences.duty, input.duty),
                            isNull(replicaSingletonFences.releasedAt)
                        )
                    )
                    .orderBy(desc(replicaSingletonFences.epoch))
                    .limit(1)
                const active = activeRows[0]
                if (
                    active !== undefined &&
                    active.holderId !== input.holderId &&
                    active.expiresAt.getTime() > input.now.getTime()
                ) {
                    return null
                }
                const maxRows = await tx
                    .select({
                        epoch: sql<number>`coalesce(max(${replicaSingletonFences.epoch}), 0)::int`,
                    })
                    .from(replicaSingletonFences)
                    .where(eq(replicaSingletonFences.duty, input.duty))
                const epoch = Number(maxRows[0]?.epoch ?? 0) + 1
                // A same-holder reacquire or an expired prior term is closed before
                // the new term starts, so at most one active row remains.
                await tx
                    .update(replicaSingletonFences)
                    .set({ releasedAt: input.now })
                    .where(
                        and(
                            eq(replicaSingletonFences.duty, input.duty),
                            isNull(replicaSingletonFences.releasedAt)
                        )
                    )
                const inserted = await tx
                    .insert(replicaSingletonFences)
                    .values({
                        duty: input.duty,
                        holderId: input.holderId,
                        epoch,
                        acquiredAt: input.now,
                        expiresAt: expiry(input.now, input.ttlMs),
                    })
                    .returning()
                const row = inserted[0]
                return row === undefined ? null : grantOf(row)
            })
        )
    }

    renew(
        input: SingletonDutyFenceRenewInput
    ): ReturnType<SingletonDutyFenceRepositoryShape['renew']> {
        const database = this.database
        return storage(database, (db) =>
            db.transaction<SingletonDutyFenceGrant | null>(async (tx) => {
                const rows = await tx
                    .update(replicaSingletonFences)
                    .set({ expiresAt: expiry(input.now, input.ttlMs) })
                    .where(
                        and(
                            eq(replicaSingletonFences.duty, input.duty),
                            eq(replicaSingletonFences.holderId, input.holderId),
                            eq(replicaSingletonFences.epoch, input.epoch),
                            isNull(replicaSingletonFences.releasedAt),
                            gt(replicaSingletonFences.expiresAt, input.now)
                        )
                    )
                    .returning()
                const row = rows[0]
                return row === undefined ? null : grantOf(row)
            })
        )
    }

    release(
        input: SingletonDutyFenceReleaseInput
    ): ReturnType<SingletonDutyFenceRepositoryShape['release']> {
        const database = this.database
        return storage(database, async (db) => {
            await db
                .update(replicaSingletonFences)
                .set({ releasedAt: input.now })
                .where(
                    and(
                        eq(replicaSingletonFences.duty, input.duty),
                        eq(replicaSingletonFences.holderId, input.holderId),
                        eq(replicaSingletonFences.epoch, input.epoch),
                        isNull(replicaSingletonFences.releasedAt)
                    )
                )
        })
    }

    recordFence(
        input: SingletonDutyFenceRecordInput
    ): ReturnType<SingletonDutyFenceRepositoryShape['recordFence']> {
        const database = this.database
        return storage(database, async (db) => {
            const rows = await db
                .update(replicaSingletonFences)
                .set({ expiresAt: expiry(input.now, input.ttlMs) })
                .where(
                    and(
                        eq(replicaSingletonFences.duty, input.duty),
                        eq(replicaSingletonFences.holderId, input.holderId),
                        eq(replicaSingletonFences.epoch, input.epoch),
                        isNull(replicaSingletonFences.releasedAt),
                        gt(replicaSingletonFences.expiresAt, input.now)
                    )
                )
                .returning()
            const row = rows[0]
            return row === undefined ? null : grantOf(row)
        })
    }
}
