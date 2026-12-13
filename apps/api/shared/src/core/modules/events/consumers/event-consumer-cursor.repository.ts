import { and, asc, eq, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    eventConsumerCursors,
    eventConsumerDeadLetters,
} from '@deployer/nest-schema/global/platform/event-consumer-cursor'
import { localEventOutbox } from '@deployer/nest-schema/global/runtime/runtime'

import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '../../database/storage'

/** The all-topics stream. Today's registry registers consumers, not subscriptions, so `*` is the only stream in use. */
export const DEFAULT_CONSUMER_STREAM = '*'

/** Where a consumer stopped: the keyset pair `(created_at, outbox id)` of the last event it handled. */
export type CursorPosition = {
    readonly createdAt: Date
    readonly outboxId: string
}

/** A cursor as it was read, used as the compare-and-set token of the next advance. */
export type CursorState = {
    readonly lastOutboxId: string | null
    readonly lastCreatedAt: Date | null
}

export type AdvanceCursorInput = {
    readonly consumer: string
    readonly stream: string
    /** The position the caller read. Both null means "no cursor row yet". */
    readonly previous: CursorState
    readonly next: CursorPosition & { readonly eventId: string | null }
    /**
     * Whether the advance records an event the consumer handled. Defaults to true; a dead-letter
     * skip advances the position without claiming a delivery.
     */
    readonly delivered?: boolean
    /** Whether the advance also counts a dead letter for this consumer. */
    readonly deadLettered?: boolean
}

export type RecordFailureInput = {
    readonly outboxId: string
    readonly error: string
    /** Attempts spent on the event AT the cursor, including this one. */
    readonly attempts: number
}

export type DeadLetterInput = {
    readonly consumer: string
    readonly stream: string
    readonly outboxId: string
    readonly eventId: string | null
    readonly topic: string
    readonly error: string
    readonly attempts: number
}

export type EventConsumerCursor = typeof eventConsumerCursors.$inferSelect
export type EventConsumerDeadLetter =
    typeof eventConsumerDeadLetters.$inferSelect

/** One cursor and the backlog still behind it, for a health indicator or an admin view. */
export type EventConsumerLag = {
    readonly consumer: string
    readonly stream: string
    readonly lastOutboxId: string | null
    readonly lastCreatedAt: Date | null
    readonly deliveredCount: number
    readonly failureCount: number
    readonly deadLetterCount: number
    readonly lastError: string | null
    readonly updatedAt: Date
    readonly lag: number
}

export type EventConsumerCursorRepositoryShape = {
    /** The stored cursor for one subscription, or null when that consumer never ran here. */
    readonly load: (
        consumer: string,
        stream: string
    ) => Effect.Effect<EventConsumerCursor | null, StorageFailure>
    /**
     * Move the cursor from `previous` to `next`, ONLY if the stored row still sits at `previous`.
     *
     * Returns false when another process advanced (or rewound) the cursor first. That is the whole
     * point: several replicas may run one consumer, and a slow replica must not drag the position
     * back over events the fast one already handled.
     */
    readonly advance: (
        input: AdvanceCursorInput
    ) => Effect.Effect<boolean, StorageFailure>
    /**
     * Spend one attempt on the event at the cursor: count it, keep the error, do not move.
     *
     * The write is a set, not an increment, so a retried call is idempotent; it is skipped when the
     * cursor has already advanced past `outboxId`, because that failure belongs to a stale attempt.
     */
    readonly recordFailure: (
        consumer: string,
        stream: string,
        input: RecordFailureInput
    ) => Effect.Effect<void, StorageFailure>
    /** Persist one poison event. Idempotent on (consumer, outbox id). */
    readonly deadLetter: (
        input: DeadLetterInput
    ) => Effect.Effect<void, StorageFailure>
    /** The most recent dead letters for one consumer, newest first. */
    readonly deadLetters: (
        consumer: string,
        limit: number
    ) => Effect.Effect<EventConsumerDeadLetter[], StorageFailure>
    /**
     * Move the cursor to an explicit position (or to zero), unconditionally.
     *
     * This is the operator half of `replay`: it never goes through the compare-and-set because the
     * operator is deliberately overriding the position. Delivery markers are untouched, so replaying
     * over events the consumer already handled is a no-op rather than a second delivery.
     */
    readonly rewind: (
        consumer: string,
        stream: string,
        position: CursorPosition | null
    ) => Effect.Effect<void, StorageFailure>
    /** Every cursor, ordered by consumer then stream. */
    readonly list: () => Effect.Effect<EventConsumerCursor[], StorageFailure>
    /** Every cursor with its backlog count, for observability (`OBS-088`). */
    readonly lag: () => Effect.Effect<EventConsumerLag[], StorageFailure>
}

/**
 * Durable per-consumer positions and dead letters for the event outbox (`OBS-002`).
 *
 * The repository owns the compare-and-set because the cursor's meaning is a database fact: a
 * position moves only from the value that was read. The catch-up service owns the delivery loop; it
 * never writes a position directly, only through {@link EventConsumerCursorRepositoryShape.advance}.
 */
export class EventConsumerCursorRepository extends Context.Service<
    EventConsumerCursorRepository,
    EventConsumerCursorRepositoryShape
>()('shared/EventConsumerCursorRepository') {
    /**
     * The database is a constructor argument (the dispatcher's `run` is a lifecycle member, and a
     * shape that names `DatabasePort` could not be called from it). Wired to
     * `BackgroundDatabasePort` for the same reason as the outbox: a consumer catch-up is background
     * work and must not borrow a request-serving connection.
     */
    static readonly live = class EventConsumerCursorRepositoryImpl implements EventConsumerCursorRepositoryShape {
        constructor(
            private readonly database: Context.Service.Shape<
                typeof DatabasePort
            >
        ) {}

        load(
            consumer: string,
            stream: string
        ): ReturnType<EventConsumerCursorRepositoryShape['load']> {
            return storage(this.database, (db) =>
                db
                    .select()
                    .from(eventConsumerCursors)
                    .where(
                        and(
                            eq(eventConsumerCursors.consumer, consumer),
                            eq(eventConsumerCursors.stream, stream)
                        )
                    )
                    .limit(1)
            ).pipe(Effect.map(([row]) => row ?? null))
        }

        advance(
            input: AdvanceCursorInput
        ): ReturnType<EventConsumerCursorRepositoryShape['advance']> {
            return Effect.gen({ self: this }, function* () {
                const delivered = input.delivered !== false
                const deadLettered = input.deadLettered === true
                const now = new Date()
                const hasPrevious =
                    input.previous.lastOutboxId !== null ||
                    input.previous.lastCreatedAt !== null

                // No cursor row yet: an insert is the advance. A conflict means somebody else got
                // there first (or the row exists at an explicit position), and the update below is
                // the only path allowed to move an existing row.
                if (!hasPrevious) {
                    const inserted = yield* storage(this.database, (db) =>
                        db
                            .insert(eventConsumerCursors)
                            .values({
                                consumer: input.consumer,
                                stream: input.stream,
                                lastOutboxId: input.next.outboxId,
                                lastCreatedAt: input.next.createdAt,
                                lastEventId: input.next.eventId,
                                deliveredCount: delivered ? 1 : 0,
                                deadLetterCount: deadLettered ? 1 : 0,
                                updatedAt: now,
                            })
                            .onConflictDoNothing()
                            .returning({
                                consumer: eventConsumerCursors.consumer,
                            })
                    )
                    if (inserted.length > 0) return true
                }

                const updated = yield* storage(this.database, (db) =>
                    db
                        .update(eventConsumerCursors)
                        .set({
                            lastOutboxId: input.next.outboxId,
                            lastCreatedAt: input.next.createdAt,
                            lastEventId: input.next.eventId,
                            deliveredCount: sql`${eventConsumerCursors.deliveredCount} + ${delivered ? 1 : 0}`,
                            deadLetterCount: sql`${eventConsumerCursors.deadLetterCount} + ${deadLettered ? 1 : 0}`,
                            // The budget is per event: a success (or a dead-letter skip) starts the
                            // next event with a clean count. `last_error` is kept for diagnosis.
                            failureCount: 0,
                            updatedAt: now,
                        })
                        // Compare-and-set on BOTH halves of the keyset pair. `IS NOT DISTINCT FROM`
                        // is what lets a null position compare equal to a null column.
                        .where(
                            and(
                                eq(
                                    eventConsumerCursors.consumer,
                                    input.consumer
                                ),
                                eq(eventConsumerCursors.stream, input.stream),
                                sql`${eventConsumerCursors.lastOutboxId} IS NOT DISTINCT FROM ${input.previous.lastOutboxId}`,
                                sql`${eventConsumerCursors.lastCreatedAt} IS NOT DISTINCT FROM ${input.previous.lastCreatedAt}`
                            )
                        )
                        .returning({
                            consumer: eventConsumerCursors.consumer,
                        })
                )
                return updated.length > 0
            })
        }

        recordFailure(
            consumer: string,
            stream: string,
            input: RecordFailureInput
        ): ReturnType<EventConsumerCursorRepositoryShape['recordFailure']> {
            return storage(this.database, (db) => {
                const now = new Date()
                return (
                    db
                        .insert(eventConsumerCursors)
                        .values({
                            consumer,
                            stream,
                            failureCount: input.attempts,
                            lastError: input.error,
                            lastFailureAt: now,
                            updatedAt: now,
                        })
                        // An UPSERT, not an update: a consumer that fails on its very first event has no
                        // cursor row yet, and if that failure were not written the attempt budget would
                        // restart at 1 on every pass — the poison event would never be dead-lettered.
                        .onConflictDoUpdate({
                            target: [
                                eventConsumerCursors.consumer,
                                eventConsumerCursors.stream,
                            ],
                            set: {
                                failureCount: input.attempts,
                                lastError: input.error,
                                lastFailureAt: now,
                                updatedAt: now,
                            },
                            // A cursor already sitting ON the failing event has moved past it: the
                            // failure is from a stale attempt and must not overwrite the new head's state.
                            setWhere: sql`${eventConsumerCursors.lastOutboxId} IS DISTINCT FROM ${input.outboxId}`,
                        })
                )
            }).pipe(Effect.asVoid)
        }

        deadLetter(
            input: DeadLetterInput
        ): ReturnType<EventConsumerCursorRepositoryShape['deadLetter']> {
            return storage(this.database, (db) =>
                db
                    .insert(eventConsumerDeadLetters)
                    .values({
                        consumer: input.consumer,
                        stream: input.stream,
                        outboxId: input.outboxId,
                        eventId: input.eventId,
                        topic: input.topic,
                        error: input.error,
                        attempts: input.attempts,
                    })
                    // A retry after a failed cursor write dead-letters the same event again: the
                    // unique key makes the second row a no-op instead of duplicate evidence.
                    .onConflictDoNothing()
            ).pipe(Effect.asVoid)
        }

        deadLetters(
            consumer: string,
            limit: number
        ): ReturnType<EventConsumerCursorRepositoryShape['deadLetters']> {
            return storage(this.database, (db) =>
                db
                    .select()
                    .from(eventConsumerDeadLetters)
                    .where(eq(eventConsumerDeadLetters.consumer, consumer))
                    .orderBy(
                        sql`${eventConsumerDeadLetters.createdAt} DESC`,
                        sql`${eventConsumerDeadLetters.id} DESC`
                    )
                    .limit(limit)
            )
        }

        rewind(
            consumer: string,
            stream: string,
            position: CursorPosition | null
        ): ReturnType<EventConsumerCursorRepositoryShape['rewind']> {
            return storage(this.database, (db) =>
                db
                    .insert(eventConsumerCursors)
                    .values({
                        consumer,
                        stream,
                        lastOutboxId: position?.outboxId ?? null,
                        lastCreatedAt: position?.createdAt ?? null,
                        lastEventId: null,
                        updatedAt: new Date(),
                    })
                    .onConflictDoUpdate({
                        target: [
                            eventConsumerCursors.consumer,
                            eventConsumerCursors.stream,
                        ],
                        set: {
                            lastOutboxId: position?.outboxId ?? null,
                            lastCreatedAt: position?.createdAt ?? null,
                            lastEventId: null,
                            // A rewind is a new run over the stream: the attempt budget and the
                            // error that stopped the old one do not apply to it.
                            failureCount: 0,
                            lastError: null,
                            lastFailureAt: null,
                            updatedAt: new Date(),
                        },
                    })
            ).pipe(Effect.asVoid)
        }

        list(): ReturnType<EventConsumerCursorRepositoryShape['list']> {
            return storage(this.database, (db) =>
                db
                    .select()
                    .from(eventConsumerCursors)
                    .orderBy(
                        asc(eventConsumerCursors.consumer),
                        asc(eventConsumerCursors.stream)
                    )
            )
        }

        lag(): ReturnType<EventConsumerCursorRepositoryShape['lag']> {
            return storage(this.database, (db) =>
                db
                    .select({
                        consumer: eventConsumerCursors.consumer,
                        stream: eventConsumerCursors.stream,
                        lastOutboxId: eventConsumerCursors.lastOutboxId,
                        lastCreatedAt: eventConsumerCursors.lastCreatedAt,
                        deliveredCount: eventConsumerCursors.deliveredCount,
                        failureCount: eventConsumerCursors.failureCount,
                        deadLetterCount: eventConsumerCursors.deadLetterCount,
                        lastError: eventConsumerCursors.lastError,
                        updatedAt: eventConsumerCursors.updatedAt,
                        // The same keyset the catch-up reads with: everything strictly after the
                        // cursor. A cursor with no position is behind the whole retained outbox.
                        lag: sql<number>`(
                            SELECT count(*)::int
                              FROM ${localEventOutbox}
                             WHERE ${eventConsumerCursors.lastCreatedAt} IS NULL
                                OR ${localEventOutbox.createdAt} > ${eventConsumerCursors.lastCreatedAt}
                                OR (${localEventOutbox.createdAt} = ${eventConsumerCursors.lastCreatedAt}
                                    AND ${localEventOutbox.id} > ${eventConsumerCursors.lastOutboxId})
                        )`,
                    })
                    .from(eventConsumerCursors)
                    .orderBy(
                        asc(eventConsumerCursors.consumer),
                        asc(eventConsumerCursors.stream)
                    )
            )
        }
    }
}
