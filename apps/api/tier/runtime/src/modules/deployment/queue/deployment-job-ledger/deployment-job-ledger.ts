import { and, asc, eq, inArray, lte, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { DeploymentQueueJobType } from '@deployer/contracts-entities'
import { deploymentJobs } from '@deployer/schema/global/runtime/deployment-job'
import {
    databaseTransaction,
    storage,
    type DatabaseShape,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import { RuntimeConflict } from '../../../../core/runtime.errors'

/** Every state one claim can be in. Terminal states are never updated again. */
export type DeploymentJobStatus =
    | 'queued'
    | 'claimed'
    | 'running'
    | 'succeeded'
    | 'failed'
    | 'cancelled'
    | 'expired'

/** One claim's row, projected the same way the queue projects its jobs (ISO timestamps). */
export type DeploymentJobAttempt = {
    readonly id: string
    readonly deploymentId: string
    readonly queueJobId: string | null
    readonly idempotencyKey: string
    readonly attemptKey: string
    readonly type: DeploymentQueueJobType
    readonly status: DeploymentJobStatus
    readonly leaseOwner: string | null
    readonly lockToken: string | null
    readonly attempt: number
    readonly maxAttempts: number
    readonly availableAt: string
    readonly heartbeatAt: string | null
    readonly leaseExpiresAt: string | null
    readonly startedAt: string | null
    readonly completedAt: string | null
    readonly outcome: string | null
    readonly error: string | null
    readonly metadata: Record<string, unknown> | null
    readonly createdAt: string
    readonly updatedAt: string
}

export type DeploymentJobClaimInput = {
    readonly deploymentId: string
    readonly queueJobId: string
    readonly idempotencyKey: string
    readonly type: DeploymentQueueJobType
    readonly attempt: number
    readonly maxAttempts: number
    readonly availableAt: string
    readonly leaseOwner: string
    readonly lockToken: string
    readonly leaseExpiresAt?: string | null
    readonly metadata?: Record<string, unknown> | null
}

export type DeploymentJobHeartbeatLedgerInput = {
    readonly queueJobId: string
    readonly leaseOwner: string
    readonly lockToken: string
    readonly heartbeatAt?: string
    readonly leaseExpiresAt?: string | null
}

export type DeploymentJobCompleteLedgerInput = {
    readonly queueJobId: string
    readonly lockToken: string
    readonly outcome?: string
    readonly result?: Record<string, unknown>
    readonly completedAt?: string
}

export type DeploymentJobFailLedgerInput = {
    readonly queueJobId: string
    readonly lockToken: string
    readonly error: string
    readonly outcome?: string
    readonly completedAt?: string
}

export type DeploymentJobCancelInput = {
    readonly queueJobId?: string
    readonly deploymentId?: string
    readonly reason: string
    readonly cancelledAt?: string
}

export type DeploymentJobExpireInput = {
    readonly queueJobId?: string
    readonly deploymentId?: string
    readonly at?: string
    readonly reason?: string
}

/**
 * The attempt ledger beside the durable queue.
 *
 * `claim` creates a row; `heartbeat` moves it to `running`; `complete`/`fail`
 * close it as a terminal attempt; `cancel`/`expire` close every still-live
 * attempt in scope. Terminal writes are guarded by `(status, lock_token)`, so a
 * late worker matches zero rows and receives `DeploymentJobConflict` instead of
 * overwriting the attempt's new owner. A re-claim is always a NEW row.
 */
export type DeploymentJobLedgerShape = {
    readonly claim: (
        input: DeploymentJobClaimInput
    ) => Effect.Effect<DeploymentJobAttempt, StorageFailure>
    readonly heartbeat: (
        input: DeploymentJobHeartbeatLedgerInput
    ) => Effect.Effect<DeploymentJobAttempt | null, StorageFailure>
    readonly complete: (
        input: DeploymentJobCompleteLedgerInput
    ) => Effect.Effect<
        DeploymentJobAttempt,
        StorageFailure | DeploymentJobConflict
    >
    readonly fail: (
        input: DeploymentJobFailLedgerInput
    ) => Effect.Effect<
        DeploymentJobAttempt,
        StorageFailure | DeploymentJobConflict
    >
    /** Closes every live attempt of the named queue job or deployment; returns how many. */
    readonly cancel: (
        input: DeploymentJobCancelInput
    ) => Effect.Effect<number, StorageFailure>
    /** Closes every live attempt whose lease lapsed at `at`; returns how many. */
    readonly expire: (
        input: DeploymentJobExpireInput
    ) => Effect.Effect<number, StorageFailure>
    readonly listForDeployment: (
        deploymentId: string
    ) => Effect.Effect<DeploymentJobAttempt[], StorageFailure>
}

/**
 * A terminal attempt refused a write from a worker that no longer owns it.
 *
 * It extends `RuntimeConflict`, so existing transport mapping still answers
 * `conflict`; `code` lets the worker tell this apart from a project-capacity
 * conflict. `message` states that NO write happened — a stale worker must never
 * be able to read a refusal as a success.
 */
export class DeploymentJobConflict extends RuntimeConflict {
    static readonly code = 'stale_job_result' as const
    readonly code = 'stale_job_result' as const
    readonly queueJobId: string | null
    readonly lockToken: string | null

    constructor(
        reason: string,
        context: {
            readonly queueJobId?: string
            readonly lockToken?: string
            readonly cause?: unknown
        } = {}
    ) {
        super({
            reason,
            ...(context.cause === undefined ? {} : { cause: context.cause }),
        })
        this.queueJobId = context.queueJobId ?? null
        this.lockToken = context.lockToken ?? null
    }

    override publicData(): Record<string, unknown> {
        return { code: this.code }
    }
}

/** The one refusal a stale terminal write gets: same message and code everywhere. */
export const staleDeploymentJobConflict = (
    queueJobId: string,
    lockToken: string
): DeploymentJobConflict =>
    new DeploymentJobConflict(
        `Queue job '${queueJobId}' is not held by lock token '${lockToken}': the attempt is already terminal or owned by another worker. The result was not recorded (stale_job_result).`,
        { queueJobId, lockToken }
    )

const LIVE_STATUSES = ['queued', 'claimed', 'running'] as const
const HELD_STATUSES = ['claimed', 'running'] as const

const iso = (value: Date | null): string | null =>
    value === null ? null : value.toISOString()

const toAttempt = (
    row: typeof deploymentJobs.$inferSelect
): DeploymentJobAttempt => ({
    id: row.id,
    deploymentId: row.deploymentId,
    queueJobId: row.queueJobId,
    idempotencyKey: row.idempotencyKey,
    attemptKey: row.attemptKey,
    type: row.type,
    status: row.status,
    leaseOwner: row.leaseOwner,
    lockToken: row.lockToken,
    attempt: row.attempt,
    maxAttempts: row.maxAttempts,
    availableAt: row.availableAt.toISOString(),
    heartbeatAt: iso(row.heartbeatAt),
    leaseExpiresAt: iso(row.leaseExpiresAt),
    startedAt: iso(row.startedAt),
    completedAt: iso(row.completedAt),
    outcome: row.outcome,
    error: row.error,
    metadata: row.metadata,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
})

/** The live attempt `queueJobId` under `lockToken`; anything terminal is out of reach. */
const heldAttempt = (queueJobId: string, lockToken: string) =>
    and(
        eq(deploymentJobs.queueJobId, queueJobId),
        eq(deploymentJobs.lockToken, lockToken),
        inArray(deploymentJobs.status, [...HELD_STATUSES])
    )

const attemptKeyOf = (input: DeploymentJobClaimInput): string =>
    `${input.idempotencyKey}:${String(input.attempt)}:${input.lockToken}`

/**
 * The durable attempt ledger over the runtime's database handle.
 *
 * Like the queue repository it is built next to the module it belongs to
 * (`new DeploymentJobLedger.live(database)`), and a spec hands in its own. Every
 * guarded write returns its row (or null) and the typed failure is raised
 * OUTSIDE the database callback.
 */
export class DeploymentJobLedgerImpl implements DeploymentJobLedgerShape {
    constructor(private readonly database: DatabaseShape) {}

    claim(
        input: DeploymentJobClaimInput
    ): ReturnType<DeploymentJobLedgerShape['claim']> {
        const attemptKey = attemptKeyOf(input)
        return databaseTransaction(this.database, (tx) =>
            Effect.gen({ self: this }, function* () {
                // A retried claim (same attempt key) is the same attempt; the queue
                // hands out a fresh lock token for a genuinely new claim.
                const [existing] = yield* tx
                    .select()
                    .from(deploymentJobs)
                    .where(eq(deploymentJobs.attemptKey, attemptKey))
                    .limit(1)
                if (existing !== undefined) return toAttempt(existing)

                const now = new Date()
                // A new claim proves the previous holder is gone, even when the
                // reaper missed it: close any still-live attempt of this queue job
                // before the new row is written.
                yield* tx
                    .update(deploymentJobs)
                    .set({
                        status: 'expired',
                        outcome: 'expired',
                        error: 'A newer claim superseded this attempt before it was reaped',
                        completedAt: now,
                        updatedAt: now,
                    })
                    .where(
                        and(
                            eq(deploymentJobs.queueJobId, input.queueJobId),
                            inArray(deploymentJobs.status, [...HELD_STATUSES])
                        )
                    )

                const [inserted] = yield* tx
                    .insert(deploymentJobs)
                    .values({
                        deploymentId: input.deploymentId,
                        queueJobId: input.queueJobId,
                        idempotencyKey: input.idempotencyKey,
                        attemptKey,
                        type: input.type,
                        status: 'claimed',
                        leaseOwner: input.leaseOwner,
                        lockToken: input.lockToken,
                        attempt: input.attempt,
                        maxAttempts: input.maxAttempts,
                        availableAt: new Date(input.availableAt),
                        startedAt: now,
                        leaseExpiresAt:
                            input.leaseExpiresAt === undefined ||
                            input.leaseExpiresAt === null
                                ? null
                                : new Date(input.leaseExpiresAt),
                        metadata: input.metadata ?? null,
                    })
                    .onConflictDoNothing({
                        target: deploymentJobs.attemptKey,
                    })
                    .returning()
                if (inserted !== undefined) return toAttempt(inserted)

                const [raced] = yield* tx
                    .select()
                    .from(deploymentJobs)
                    .where(eq(deploymentJobs.attemptKey, attemptKey))
                    .limit(1)
                if (raced === undefined)
                    return yield* Effect.fail(
                        new StorageFailure({
                            cause: new Error(
                                `attempt key '${attemptKey}' conflicted but no row exists`
                            ),
                        })
                    )
                return toAttempt(raced)
            })
        )
    }

    heartbeat(
        input: DeploymentJobHeartbeatLedgerInput
    ): ReturnType<DeploymentJobLedgerShape['heartbeat']> {
        return storage(this.database, (db) =>
            Effect.gen(function* () {
                const now =
                    input.heartbeatAt === undefined
                        ? new Date()
                        : new Date(input.heartbeatAt)
                const [row] = yield* db
                    .update(deploymentJobs)
                    .set({
                        status: 'running',
                        heartbeatAt: now,
                        ...(input.leaseExpiresAt === undefined
                            ? {}
                            : {
                                  leaseExpiresAt:
                                      input.leaseExpiresAt === null
                                          ? null
                                          : new Date(input.leaseExpiresAt),
                              }),
                        updatedAt: now,
                    })
                    .where(
                        and(
                            heldAttempt(input.queueJobId, input.lockToken),
                            eq(deploymentJobs.leaseOwner, input.leaseOwner)
                        )
                    )
                    .returning()
                return row === undefined ? null : toAttempt(row)
            })
        )
    }

    complete(
        input: DeploymentJobCompleteLedgerInput
    ): ReturnType<DeploymentJobLedgerShape['complete']> {
        return storage(this.database, (db) =>
            Effect.gen(function* () {
                const now =
                    input.completedAt === undefined
                        ? new Date()
                        : new Date(input.completedAt)
                const [row] = yield* db
                    .update(deploymentJobs)
                    .set({
                        status: 'succeeded',
                        completedAt: now,
                        heartbeatAt: now,
                        outcome: input.outcome ?? 'succeeded',
                        error: null,
                        ...(input.result === undefined
                            ? {}
                            : {
                                  metadata: sql`coalesce(${deploymentJobs.metadata}, '{}'::jsonb) || ${JSON.stringify({ result: input.result })}::jsonb`,
                              }),
                        updatedAt: now,
                    })
                    .where(heldAttempt(input.queueJobId, input.lockToken))
                    .returning()
                return row === undefined ? null : toAttempt(row)
            })
        ).pipe(
            Effect.flatMap((attempt) =>
                attempt === null
                    ? Effect.fail(
                          staleDeploymentJobConflict(
                              input.queueJobId,
                              input.lockToken
                          )
                      )
                    : Effect.succeed(attempt)
            )
        )
    }

    fail(
        input: DeploymentJobFailLedgerInput
    ): ReturnType<DeploymentJobLedgerShape['fail']> {
        return storage(this.database, (db) =>
            Effect.gen(function* () {
                const now =
                    input.completedAt === undefined
                        ? new Date()
                        : new Date(input.completedAt)
                const [row] = yield* db
                    .update(deploymentJobs)
                    .set({
                        status: 'failed',
                        completedAt: now,
                        heartbeatAt: now,
                        outcome: input.outcome ?? 'failed',
                        error: input.error,
                        updatedAt: now,
                    })
                    .where(heldAttempt(input.queueJobId, input.lockToken))
                    .returning()
                return row === undefined ? null : toAttempt(row)
            })
        ).pipe(
            Effect.flatMap((attempt) =>
                attempt === null
                    ? Effect.fail(
                          staleDeploymentJobConflict(
                              input.queueJobId,
                              input.lockToken
                          )
                      )
                    : Effect.succeed(attempt)
            )
        )
    }

    cancel(
        input: DeploymentJobCancelInput
    ): ReturnType<DeploymentJobLedgerShape['cancel']> {
        if (input.queueJobId === undefined && input.deploymentId === undefined)
            return Effect.succeed(0)
        return storage(this.database, (db) =>
            Effect.gen(function* () {
                const now =
                    input.cancelledAt === undefined
                        ? new Date()
                        : new Date(input.cancelledAt)
                const conditions = [
                    inArray(deploymentJobs.status, [...LIVE_STATUSES]),
                ]
                if (input.queueJobId !== undefined)
                    conditions.push(
                        eq(deploymentJobs.queueJobId, input.queueJobId)
                    )
                if (input.deploymentId !== undefined)
                    conditions.push(
                        eq(deploymentJobs.deploymentId, input.deploymentId)
                    )
                const rows = yield* db
                    .update(deploymentJobs)
                    .set({
                        status: 'cancelled',
                        outcome: 'cancelled',
                        error: input.reason,
                        completedAt: now,
                        updatedAt: now,
                    })
                    .where(and(...conditions))
                    .returning({ id: deploymentJobs.id })
                return rows.length
            })
        )
    }

    expire(
        input: DeploymentJobExpireInput
    ): ReturnType<DeploymentJobLedgerShape['expire']> {
        if (input.queueJobId === undefined && input.deploymentId === undefined)
            return Effect.succeed(0)
        return storage(this.database, (db) =>
            Effect.gen(function* () {
                const at =
                    input.at === undefined ? new Date() : new Date(input.at)
                const conditions = [
                    inArray(deploymentJobs.status, [...LIVE_STATUSES]),
                    lte(deploymentJobs.leaseExpiresAt, at),
                ]
                if (input.queueJobId !== undefined)
                    conditions.push(
                        eq(deploymentJobs.queueJobId, input.queueJobId)
                    )
                if (input.deploymentId !== undefined)
                    conditions.push(
                        eq(deploymentJobs.deploymentId, input.deploymentId)
                    )
                const rows = yield* db
                    .update(deploymentJobs)
                    .set({
                        status: 'expired',
                        outcome: 'expired',
                        error:
                            input.reason ??
                            'Execution lease expired; the worker is gone and the attempt is closed',
                        completedAt: at,
                        updatedAt: at,
                    })
                    .where(and(...conditions))
                    .returning({ id: deploymentJobs.id })
                return rows.length
            })
        )
    }

    listForDeployment(
        deploymentId: string
    ): ReturnType<DeploymentJobLedgerShape['listForDeployment']> {
        return storage(this.database, (db) =>
            Effect.gen(function* () {
                const rows = yield* db
                    .select()
                    .from(deploymentJobs)
                    .where(eq(deploymentJobs.deploymentId, deploymentId))
                    .orderBy(
                        asc(deploymentJobs.createdAt),
                        asc(deploymentJobs.attempt)
                    )
                return rows.map(toAttempt)
            })
        )
    }
}

export class DeploymentJobLedger extends Context.Service<
    DeploymentJobLedger,
    DeploymentJobLedgerShape
>()('runtime/DeploymentJobLedger') {
    static readonly live = DeploymentJobLedgerImpl
}
