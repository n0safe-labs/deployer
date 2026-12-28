import { randomUUID } from 'node:crypto'

import { and, asc, eq, gt, inArray, or, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    eventConsumerDeliveries,
    localEventOutbox,
} from '@deployer/schema/global/runtime/runtime'

import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '../../database/storage'

type OutboxRow = typeof localEventOutbox.$inferSelect
type OutboxState = OutboxRow['state']

export type { OutboxRow }

/** How long a claimant owns a row before another dispatcher may take it. */
const CLAIM_LEASE_MS = 30_000

/**
 * Retry backoff: exponential in the attempt count, then jittered down to
 * 50–100 % of that value and capped at a minute. The jitter stops every row
 * that failed on the same tick from retrying on the same later tick.
 */
export function retryDelayMs(attempt: number, random: () => number): number {
    const backoff = Math.min(60_000, 1_000 * 2 ** Math.max(0, attempt - 1))
    return Math.min(60_000, backoff * (0.5 + random() * 0.5))
}

/**
 * The claim is still this dispatcher's: `dispatching` and unexpired.
 *
 * Every write that ENDS a claim (sent, retry, dead-letter) carries this predicate, so a dispatcher whose lease expired
 * mid-batch — a slow consumer, a stalled process — cannot overwrite the row the next claimant now owns. That is what
 * keeps a partial batch from being committed (and notified) twice.
 */
const heldByUnexpiredLease = sql`${localEventOutbox.state} = 'dispatching' AND ${localEventOutbox.lockedUntil} > now()`

export type LocalEventOutboxRepositoryShape = {
    /** Insert a new pending outbox item. */
    readonly enqueue: (input: {
        topic: string
        payload: Record<string, unknown>
        nodeId: string
        eventId?: string | null
    }) => Effect.Effect<void, StorageFailure>
    /**
     * Claim up to `limit` due items for THIS process, atomically, oldest first.
     *
     * ── WHY THIS REPLACES `findDue` + `dispatchOne` ─────────────────────────
     * Several processes run this dispatcher against one table. A plain `SELECT ... LIMIT n` lets two of them read the same
     * rows and deliver them twice, and re-reading each row afterwards doubled the queries for no benefit.
     *
     * The claim is a single statement so there is no window between reading and marking: `FOR UPDATE SKIP LOCKED` makes
     * concurrent claimants pass over each other's rows instead of blocking, and `RETURNING` hands back the claimed rows
     * so the caller never re-reads them. Measured against 4 concurrent claimants over 200 rows: 200 claimed, 0 duplicated.
     *
     * `state = 'dispatching'` plus `locked_until` makes the claim a LEASE, so a process that dies mid-dispatch does not
     * strand its rows — see {@link reclaimExpired}.
     *
     * Every claim is one ATTEMPT: `retry_count` is incremented here, so a row that keeps being reclaimed after a crash
     * (or a dead process) spends the same budget as one whose consumer throws, and is dead-lettered instead of retried
     * forever. The returned rows carry the incremented count and are sorted by `(created_at, id)`: `RETURNING` does not
     * promise the sub-select's order, and the dispatcher relies on oldest-first to drain a backlog in enqueue order.
     */
    readonly claimDue: (
        limit: number,
        nodeId: string
    ) => Effect.Effect<OutboxRow[], StorageFailure>
    /**
     * Return rows whose claim expired to `pending`. `claimDue` already accepts an expired claim, so this is only for
     * observability — a crashed dispatch becomes visible as a retry rather than as a row that quietly sat in between.
     */
    readonly reclaimExpired: (
        nodeId: string
    ) => Effect.Effect<number, StorageFailure>
    /** Load a single outbox item by id. */
    readonly findById: (
        id: string
    ) => Effect.Effect<OutboxRow | null, StorageFailure>
    /** The row carrying an envelope's event id — what a LISTEN/NOTIFY message names. */
    readonly findByEventId: (
        eventId: string
    ) => Effect.Effect<OutboxRow | null, StorageFailure>
    /** Named consumers that already handled this row (durable cursors, `ARCH-062`). */
    readonly deliveredConsumers: (
        outboxId: string
    ) => Effect.Effect<string[], StorageFailure>
    /** Record that one consumer handled this row. Idempotent: a repeat is a no-op. */
    readonly markConsumerDelivered: (
        outboxId: string,
        consumer: string
    ) => Effect.Effect<void, StorageFailure>
    /** Load outbox items for a topic, optionally after a createdAt cursor. */
    readonly findByTopic: (
        topic: string,
        options: {
            states?: readonly OutboxState[]
            afterCreatedAt?: Date | null
            limit: number
        }
    ) => Effect.Effect<OutboxRow[], StorageFailure>
    /**
     * Read the rows AFTER a consumer's position, oldest first, in EVERY state.
     *
     * `claimDue` is a delivery claim for one process; this is the durable read a consumer cursor
     * uses, so it deliberately includes `sent` rows: an event another process dispatched before
     * this one started is exactly what a new consumer must catch up on. `(created_at, id)` is the
     * keyset order and the cursor is that pair, so a page boundary cannot skip or repeat a row.
     *
     * A row under a LIVE claim is included too. Filtering it out would be worse than a duplicate:
     * the claim owner only delivers to the consumers registered in ITS process, so skipping the row
     * here would advance the cursor past an event this consumer never saw. At-least-once is what
     * the delivery markers and the idempotency contract are for.
     *
     * `afterCreatedAt`/`afterId` are both null for "from the beginning", which is what a consumer
     * with no cursor row does. `topic` narrows the read when the cursor belongs to a topic-scoped
     * stream (`stream <> '*'`); the all-topics stream leaves it undefined.
     */
    readonly listAfter: (input: {
        readonly afterCreatedAt: Date | null
        readonly afterId: string | null
        readonly limit: number
        readonly topic?: string
    }) => Effect.Effect<OutboxRow[], StorageFailure>
    /**
     * Whether an envelope's event was already dispatched. Compares the `event_id` COLUMN, which the unique index covers,
     * rather than scanning `payload ->> 'eventId'` per row.
     */
    readonly hasSentDuplicateEventId: (
        currentId: string,
        eventId: string
    ) => Effect.Effect<boolean, StorageFailure>
    /** Mark an item as sent. Clears the claim so the row is no longer leased. */
    readonly markSent: (id: string) => Effect.Effect<boolean, StorageFailure>
    /**
     * Schedule a retry with an exponential backoff, or dead-letter when the attempt budget is spent.
     *
     * `attempt` is the count the {@link claimDue} already recorded (1 for the first delivery). Both outcomes are
     * guarded by the unexpired lease: a claimant whose lease was reclaimed cannot reschedule a row another dispatcher
     * now owns.
     */
    readonly scheduleRetry: (
        id: string,
        attempt: number,
        maxRetries: number
    ) => Effect.Effect<'retry' | 'dead_letter' | 'lease_lost', StorageFailure>
    /** Move an item to the dead-letter state. False when the lease was no longer held. */
    readonly markDeadLetter: (
        id: string,
        attempt: number
    ) => Effect.Effect<boolean, StorageFailure>
}

/**
 * The single data-access layer for the transactional outbox table. Extracted from the dispatcher and the deployment
 * read-model projector, which were reaching into the DB directly (violating the service → repository layering).
 */
export class LocalEventOutboxRepository extends Context.Service<
    LocalEventOutboxRepository,
    LocalEventOutboxRepositoryShape
>()('shared/LocalEventOutboxRepository') {
    /**
     * The database is a constructor argument: the dispatcher's `run` is a lifecycle member, so its
     * shape cannot name `DatabasePort` and the outbox cannot be yielded from it.
     */
    static readonly live = class LocalEventOutboxRepositoryImpl implements LocalEventOutboxRepositoryShape {
        constructor(
            private readonly database: Context.Service.Shape<
                typeof DatabasePort
            >,
            /** Injected by specs so the retry-delay range is deterministic. */
            private readonly random: () => number = Math.random
        ) {}

        enqueue(
            input: Parameters<LocalEventOutboxRepositoryShape['enqueue']>[0]
        ): ReturnType<LocalEventOutboxRepositoryShape['enqueue']> {
            return Effect.suspend(() => {
                const now = new Date()
                return storage(this.database, (db) =>
                    db.insert(localEventOutbox).values({
                        id: randomUUID(),
                        nodeId: input.nodeId,
                        topic: input.topic,
                        payload: input.payload,
                        state: 'pending',
                        retryCount: 0,
                        nextRetryAt: now,
                        eventId: input.eventId ?? null,
                        createdAt: now,
                        updatedAt: now,
                    })
                ).pipe(Effect.asVoid)
            })
        }

        claimDue(
            limit: number,
            nodeId: string
        ): ReturnType<LocalEventOutboxRepositoryShape['claimDue']> {
            return storage(this.database, (db) => Effect.gen(function* () {
                const claim = sql`
                    UPDATE ${localEventOutbox}
                       SET state = 'dispatching',
                           retry_count = ${localEventOutbox.retryCount} + 1,
                           locked_until = now() + (${CLAIM_LEASE_MS} * interval '1 millisecond'),
                           updated_at = now()
                     WHERE id IN (
                         SELECT id FROM ${localEventOutbox}
                          WHERE node_id = ${nodeId}
                            AND next_retry_at <= now()
                            AND (
                                state = 'pending'
                                OR (state = 'dispatching' AND locked_until < now())
                            )
                          ORDER BY created_at
                          FOR UPDATE SKIP LOCKED
                          LIMIT ${limit}
                     )
                    RETURNING id,
                              node_id AS "nodeId",
                              topic,
                              payload,
                              state,
                              retry_count AS "retryCount",
                              next_retry_at AS "nextRetryAt",
                              event_id AS "eventId",
                              locked_until AS "lockedUntil",
                              created_at AS "createdAt",
                              updated_at AS "updatedAt"
                `
                // `db.execute` hands back the driver's rows, keyed by COLUMN name: without the casts above,
                // `row.retryCount` is `undefined` and every retry schedules an invalid date.
                const result = yield* db.execute(claim)
                return [...(result.rows as OutboxRow[])].sort(
                    (left, right) =>
                        new Date(left.createdAt).getTime() -
                            new Date(right.createdAt).getTime() ||
                        left.id.localeCompare(right.id)
                )
            }))
        }

        reclaimExpired(
            nodeId: string
        ): ReturnType<LocalEventOutboxRepositoryShape['reclaimExpired']> {
            return storage(this.database, (db) =>
                db
                    .update(localEventOutbox)
                    .set({
                        state: 'pending',
                        lockedUntil: null,
                        updatedAt: new Date(),
                    })
                    .where(
                        and(
                            eq(localEventOutbox.nodeId, nodeId),
                            eq(localEventOutbox.state, 'dispatching'),
                            sql`${localEventOutbox.lockedUntil} < now()`
                        )
                    )
                    .returning({ id: localEventOutbox.id })
            ).pipe(Effect.map((rows) => rows.length))
        }

        findById(
            id: string
        ): ReturnType<LocalEventOutboxRepositoryShape['findById']> {
            return storage(this.database, (db) =>
                db
                    .select()
                    .from(localEventOutbox)
                    .where(eq(localEventOutbox.id, id))
                    .limit(1)
            ).pipe(Effect.map(([row]) => row ?? null))
        }

        findByEventId(
            eventId: string
        ): ReturnType<LocalEventOutboxRepositoryShape['findByEventId']> {
            return storage(this.database, (db) =>
                db
                    .select()
                    .from(localEventOutbox)
                    .where(eq(localEventOutbox.eventId, eventId))
                    .limit(1)
            ).pipe(Effect.map(([row]) => row ?? null))
        }

        deliveredConsumers(
            outboxId: string
        ): ReturnType<LocalEventOutboxRepositoryShape['deliveredConsumers']> {
            return storage(this.database, (db) =>
                db
                    .select({ consumer: eventConsumerDeliveries.consumer })
                    .from(eventConsumerDeliveries)
                    .where(eq(eventConsumerDeliveries.outboxId, outboxId))
            ).pipe(Effect.map((rows) => rows.map(({ consumer }) => consumer)))
        }

        markConsumerDelivered(
            outboxId: string,
            consumer: string
        ): ReturnType<
            LocalEventOutboxRepositoryShape['markConsumerDelivered']
        > {
            return storage(this.database, (db) =>
                db
                    .insert(eventConsumerDeliveries)
                    .values({ outboxId, consumer })
                    // A retry races the same marker: the unique index makes the second insert a no-op.
                    .onConflictDoNothing()
            ).pipe(Effect.asVoid)
        }

        findByTopic(
            topic: string,
            options: Parameters<
                LocalEventOutboxRepositoryShape['findByTopic']
            >[1]
        ): ReturnType<LocalEventOutboxRepositoryShape['findByTopic']> {
            return storage(this.database, (db) => {
                const conditions = [eq(localEventOutbox.topic, topic)]
                if (options.states && options.states.length > 0) {
                    conditions.push(
                        inArray(localEventOutbox.state, [...options.states])
                    )
                }
                if (options.afterCreatedAt) {
                    conditions.push(
                        gt(localEventOutbox.createdAt, options.afterCreatedAt)
                    )
                }
                return db
                    .select()
                    .from(localEventOutbox)
                    .where(and(...conditions))
                    .orderBy(
                        asc(localEventOutbox.createdAt),
                        asc(localEventOutbox.id)
                    )
                    .limit(options.limit)
            })
        }

        listAfter(
            input: Parameters<LocalEventOutboxRepositoryShape['listAfter']>[0]
        ): ReturnType<LocalEventOutboxRepositoryShape['listAfter']> {
            return storage(this.database, (db) => {
                const topic =
                    input.topic === undefined
                        ? undefined
                        : eq(localEventOutbox.topic, input.topic)
                // The keyset is the cursor itself: strictly after the position, ties broken by id.
                // Without both halves there is no position, so a null pair reads from the beginning.
                const after =
                    input.afterCreatedAt !== null && input.afterId !== null
                        ? or(
                              gt(
                                  localEventOutbox.createdAt,
                                  input.afterCreatedAt
                              ),
                              and(
                                  eq(
                                      localEventOutbox.createdAt,
                                      input.afterCreatedAt
                                  ),
                                  gt(localEventOutbox.id, input.afterId)
                              )
                          )
                        : undefined
                return db
                    .select()
                    .from(localEventOutbox)
                    .where(and(topic, after))
                    .orderBy(
                        asc(localEventOutbox.createdAt),
                        asc(localEventOutbox.id)
                    )
                    .limit(input.limit)
            })
        }

        hasSentDuplicateEventId(
            currentId: string,
            eventId: string
        ): ReturnType<
            LocalEventOutboxRepositoryShape['hasSentDuplicateEventId']
        > {
            return storage(this.database, (db) =>
                db
                    .select({ id: localEventOutbox.id })
                    .from(localEventOutbox)
                    .where(
                        and(
                            eq(localEventOutbox.state, 'sent'),
                            eq(localEventOutbox.eventId, eventId),
                            sql`${localEventOutbox.id} <> ${currentId}`
                        )
                    )
                    .limit(1)
            ).pipe(Effect.map((rows) => rows.length > 0))
        }

        markSent(
            id: string
        ): ReturnType<LocalEventOutboxRepositoryShape['markSent']> {
            return storage(this.database, (db) =>
                db
                    .update(localEventOutbox)
                    .set({
                        state: 'sent',
                        lockedUntil: null,
                        updatedAt: new Date(),
                    })
                    // Commit is a compare-and-set on the CLAIM: only the dispatcher that still holds the lease may
                    // close the row, so a claimant whose lease expired cannot overwrite the new owner's delivery.
                    .where(
                        and(eq(localEventOutbox.id, id), heldByUnexpiredLease)
                    )
                    .returning({ id: localEventOutbox.id })
            ).pipe(Effect.map((rows) => rows.length > 0))
        }

        markDeadLetter(
            id: string,
            attempt: number
        ): ReturnType<LocalEventOutboxRepositoryShape['markDeadLetter']> {
            return storage(this.database, (db) =>
                db
                    .update(localEventOutbox)
                    .set({
                        state: 'dead_letter',
                        retryCount: attempt,
                        lockedUntil: null,
                        updatedAt: new Date(),
                    })
                    .where(
                        and(eq(localEventOutbox.id, id), heldByUnexpiredLease)
                    )
                    .returning({ id: localEventOutbox.id })
            ).pipe(Effect.map((rows) => rows.length > 0))
        }

        scheduleRetry(
            id: string,
            attempt: number,
            maxRetries: number
        ): ReturnType<LocalEventOutboxRepositoryShape['scheduleRetry']> {
            return Effect.gen({ self: this }, function* () {
                // `attempt` was counted by the claim; the budget is spent, so make the row terminal.
                if (attempt >= maxRetries) {
                    const moved = yield* this.markDeadLetter(id, attempt)
                    return moved
                        ? ('dead_letter' as const)
                        : ('lease_lost' as const)
                }
                const delayMs = retryDelayMs(attempt, this.random)
                const nextRetryAt = new Date(Date.now() + delayMs)
                const rows = yield* storage(this.database, (db) =>
                    db
                        .update(localEventOutbox)
                        .set({
                            state: 'pending',
                            nextRetryAt,
                            lockedUntil: null,
                            updatedAt: new Date(),
                        })
                        // Never write `retryCount`: the claim owns the attempt count, and a stale claimant must not
                        // recycle a row the current owner is still delivering.
                        .where(
                            and(
                                eq(localEventOutbox.id, id),
                                heldByUnexpiredLease
                            )
                        )
                        .returning({ id: localEventOutbox.id })
                )
                return rows.length > 0
                    ? ('retry' as const)
                    : ('lease_lost' as const)
            })
        }
    }
}
