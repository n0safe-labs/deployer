import { Context, Effect } from 'effect'

import { coreDomainEventEnvelopeSchema } from '@deployer/contracts-entities'

import { StorageFailure } from '../../database/storage'

import {
    DEFAULT_CONSUMER_STREAM,
    type CursorPosition,
    type CursorState,
    type EventConsumerCursorRepositoryShape,
} from './event-consumer-cursor.repository'

import type { EventConsumerRegistryShape } from './event-consumer-registry'
import type {
    LocalEventOutboxRepositoryShape,
    OutboxRow,
} from '../outbox/local-event-outbox.repository'

/** Rows read per query. Small enough that one batch never holds a long lock, large enough to drain a backlog. */
const CATCH_UP_BATCH = 100

/**
 * Attempts spent on ONE event before the consumer gives up on it.
 *
 * This is the consumer's own budget, separate from the outbox dispatcher's `MAX_RETRIES`: the
 * dispatcher retries the ROW, while this decides when a poison event must stop holding a
 * consumer's cursor. A restart does not reset it — the count lives on the cursor row.
 */
export const MAX_DELIVERY_ATTEMPTS = 5

/** What one catch-up pass did, per consumer or summed across consumers. */
export type OutboxCatchUpSummary = {
    /** Events handed to the consumer in this pass. */
    readonly delivered: number
    /** Consumer failures recorded in this pass; a dead-lettered event counts here too. */
    readonly failed: number
    /** Events moved to `event_consumer_dead_letters` in this pass. */
    readonly deadLettered: number
    /**
     * Events the pass KNOWS are still behind the cursor: the failed event plus everything after it
     * in the batch that was already read. A pass that drained everything reports 0; the exact
     * backlog is `EventConsumerCursorRepository.lag()`, which costs one count query and is
     * therefore the observability read, not the tick.
     */
    readonly lag: number
}

/** Rewind target for a replay: omit to keep the cursor, `null` to replay from the beginning. */
export type ReplayConsumerInput = {
    readonly from?: CursorPosition | null
    /** Defaults to the all-topics stream. */
    readonly stream?: string
}

export type OutboxConsumerCatchUpShape = {
    /**
     * One pass over every registered consumer, each from its own cursor.
     *
     * Runs on the dispatcher's existing lifecycle tick — there is no second timer. A consumer that
     * was down, or that registered after the process started, reads the outbox itself.
     */
    readonly catchUpAll: (
        limit?: number
    ) => Effect.Effect<OutboxCatchUpSummary, StorageFailure>
    /** One pass over one consumer and stream. */
    readonly catchUpConsumer: (
        consumer: string,
        stream?: string,
        limit?: number
    ) => Effect.Effect<OutboxCatchUpSummary, StorageFailure>
    /**
     * Operator/CLI replay: rewind (or keep) the cursor and run one pass for one consumer.
     *
     * Returns the number of events delivered in the pass (0 when the consumer is not registered,
     * or when every event behind the new position already has a delivery marker). Delivery markers
     * are untouched, so replaying over events the consumer already handled re-delivers nothing —
     * the pass is idempotent; replaying over dead-lettered (never marked) events delivers them again.
     */
    readonly replay: (
        consumer: string,
        input?: ReplayConsumerInput
    ) => Effect.Effect<number, StorageFailure>
}

/** How one read row ended. */
type RowOutcome = {
    readonly kind: 'delivered' | 'skipped' | 'dead_lettered' | 'failed' | 'lost'
    /** The position after the outcome; unchanged for `failed` and `lost`. */
    readonly cursor: CursorState
    /** Consecutive attempts spent on the NEXT event (0 after a move). */
    readonly attempts: number
}

const positionOf = (row: OutboxRow): CursorState => ({
    lastOutboxId: row.id,
    lastCreatedAt: row.createdAt,
})

/**
 * Delivers outbox rows to registered consumers from their DURABLE cursors (`OBS-002`).
 *
 * ── WHY THIS IS NOT A SECOND POLLER ─────────────────────────────────────────
 * The dispatcher already wakes every few seconds; `catchUpAll` is a method it calls at the end of
 * that tick. A second `run()` would double the timers, the jitter and the shutdown story for no
 * gain, and could deliver the same row in two independent loops.
 *
 * ── WHY IT READS THE OUTBOX, NOT THE DISPATCHER'S BATCH ─────────────────────
 * `dispatchClaimed` only knows the rows THIS process claimed. A consumer that was down, or that an
 * operator just registered, is behind rows another process already marked `sent`; the cursor read
 * is what makes at-least-once delivery true across processes and restarts.
 *
 * ── WHY A FAILURE STOPS THE CONSUMER, NOT THE PASS ──────────────────────────
 * Rows are delivered in `(created_at, id)` order and the cursor only moves forward. Skipping a
 * failed event to advance past it would lose it silently. So the consumer stops at the failure
 * until the attempt budget is spent; after that the event is dead-lettered (which keeps its id,
 * topic and error for a replay) and the cursor moves on so one poison event cannot block the
 * stream forever. A failure of one CONSUMER never aborts the others, and none of them is allowed
 * to abort `dispatchPending`.
 *
 * ── WHY A COMPARE-AND-SET LOSS IS NORMAL ───────────────────────────────────
 * Consumer names are global, so several replicas may run the same consumer. The first advance
 * wins; the others stop this pass and re-read the new position on the next tick. Delivery stays
 * at-least-once across those replicas — the delivery markers, not the cursor, are what make a
 * repeat a no-op — which is why a loss is logged at debug level, not as an error.
 */
export class OutboxConsumerCatchUp extends Context.Service<
    OutboxConsumerCatchUp,
    OutboxConsumerCatchUpShape
>()('shared/OutboxConsumerCatchUp') {
    static readonly live = class OutboxConsumerCatchUpImpl implements OutboxConsumerCatchUpShape {
        constructor(
            private readonly consumers: EventConsumerRegistryShape,
            private readonly outbox: LocalEventOutboxRepositoryShape,
            private readonly cursors: EventConsumerCursorRepositoryShape
        ) {}

        catchUpAll(
            limit: number = CATCH_UP_BATCH
        ): ReturnType<OutboxConsumerCatchUpShape['catchUpAll']> {
            return Effect.gen({ self: this }, function* () {
                const summary = {
                    delivered: 0,
                    failed: 0,
                    deadLettered: 0,
                    lag: 0,
                }
                for (const consumer of this.consumers.names) {
                    const result = yield* this.catchUpConsumer(
                        consumer,
                        DEFAULT_CONSUMER_STREAM,
                        limit
                    )
                    summary.delivered += result.delivered
                    summary.failed += result.failed
                    summary.deadLettered += result.deadLettered
                    summary.lag += result.lag
                }
                return summary
            })
        }

        catchUpConsumer(
            consumer: string,
            stream: string = DEFAULT_CONSUMER_STREAM,
            limit: number = CATCH_UP_BATCH
        ): ReturnType<OutboxConsumerCatchUpShape['catchUpConsumer']> {
            const { consumers } = this
            return Effect.gen({ self: this }, function* () {
                const summary = {
                    delivered: 0,
                    failed: 0,
                    deadLettered: 0,
                    lag: 0,
                }
                // A consumer may be registered after this service booted; `has` is also what keeps a
                // stale cursor (from a consumer removed from the code) from being advanced forever.
                if (!consumers.has(consumer)) return summary

                const stored = yield* this.cursors.load(consumer, stream)
                let cursor: CursorState = {
                    lastOutboxId: stored?.lastOutboxId ?? null,
                    lastCreatedAt: stored?.lastCreatedAt ?? null,
                }
                let attempts = stored?.failureCount ?? 0
                let rows: readonly OutboxRow[] = []
                let stopped = false

                do {
                    rows = yield* this.outbox.listAfter({
                        afterCreatedAt: cursor.lastCreatedAt,
                        afterId: cursor.lastOutboxId,
                        limit,
                        ...(stream === DEFAULT_CONSUMER_STREAM
                            ? {}
                            : { topic: stream }),
                    })

                    for (const [index, row] of rows.entries()) {
                        const outcome = yield* this.deliverRow(
                            consumer,
                            stream,
                            { cursor, attempts },
                            row
                        )
                        cursor = outcome.cursor
                        attempts = outcome.attempts

                        switch (outcome.kind) {
                            case 'delivered':
                                summary.delivered += 1
                                break
                            // The marker means this consumer already handled the row (the local
                            // dispatcher marked it as it published). The cursor still has to move,
                            // or the next pass would read the same row forever.
                            case 'skipped':
                                break
                            case 'dead_lettered':
                                summary.failed += 1
                                summary.deadLettered += 1
                                break
                            case 'failed':
                                summary.failed += 1
                                // The failed row and everything read after it are known to remain.
                                summary.lag += rows.length - index
                                stopped = true
                                break
                            case 'lost':
                                // Another replica advanced the cursor first. It is ahead of us; do
                                // not drag the position back, and do not keep delivering behind it.
                                // Debug, not warning: consumer names are global, so this is the
                                // normal outcome for every replica but the winner.
                                yield* Effect.logDebug(
                                    `Consumer '${consumer}' cursor moved by another process; stopping this pass`
                                )
                                stopped = true
                                break
                        }
                        if (stopped) break
                    }
                } while (!stopped && rows.length === limit)

                return summary
            })
        }

        replay(
            consumer: string,
            input: ReplayConsumerInput = {}
        ): ReturnType<OutboxConsumerCatchUpShape['replay']> {
            return Effect.gen({ self: this }, function* () {
                const stream = input.stream ?? DEFAULT_CONSUMER_STREAM
                // `undefined` keeps the cursor: "run a pass now" without moving the position.
                // `null` rewinds to zero, which replays the whole retained outbox for this consumer.
                if (input.from !== undefined) {
                    yield* this.cursors.rewind(consumer, stream, input.from)
                }
                const result = yield* this.catchUpConsumer(consumer, stream)
                return result.delivered
            })
        }

        /**
         * One row, one consumer. Never fails for a consumer failure; only the cursor/outbox writes
         * can fail, and that `StorageFailure` is the caller's to report.
         */
        private deliverRow(
            consumer: string,
            stream: string,
            state: { readonly cursor: CursorState; readonly attempts: number },
            row: OutboxRow
        ): Effect.Effect<RowOutcome, StorageFailure> {
            const { cursors, consumers, outbox } = this
            const advance = (delivered: boolean, deadLettered: boolean) =>
                cursors.advance({
                    consumer,
                    stream,
                    previous: state.cursor,
                    next: {
                        outboxId: row.id,
                        createdAt: row.createdAt,
                        eventId: row.eventId,
                    },
                    delivered,
                    deadLettered,
                })
            const moved = (kind: RowOutcome['kind']): RowOutcome =>
                kind === 'failed' || kind === 'lost'
                    ? { kind, cursor: state.cursor, attempts: state.attempts }
                    : { kind, cursor: positionOf(row), attempts: 0 }
            const deadLetter = (error: string, attempts: number) =>
                cursors.deadLetter({
                    consumer,
                    stream,
                    outboxId: row.id,
                    eventId: row.eventId,
                    topic: row.topic,
                    error,
                    attempts,
                })

            return Effect.gen(function* () {
                const already = yield* outbox.deliveredConsumers(row.id)
                if (already.includes(consumer)) {
                    if (!(yield* advance(true, false))) return moved('lost')
                    return moved('skipped')
                }

                // The outbox itself gave up on this row (invalid envelope, or its own retry budget
                // was spent). Retrying it here would burn this consumer's budget on an event that
                // cannot succeed; record it as this consumer's dead letter and step over it.
                if (row.state === 'dead_letter') {
                    yield* deadLetter('outbox_dead_letter', 0)
                    if (!(yield* advance(false, true))) return moved('lost')
                    return moved('dead_lettered')
                }

                const parsed = coreDomainEventEnvelopeSchema.safeParse(
                    row.payload
                )
                if (!parsed.success) {
                    yield* deadLetter('invalid_envelope_schema', 0)
                    if (!(yield* advance(false, true))) return moved('lost')
                    return moved('dead_lettered')
                }

                const failure = yield* consumers
                    .handleOne(consumer, parsed.data)
                    .pipe(
                        Effect.match({
                            onFailure: (error) => error,
                            onSuccess: () => undefined,
                        })
                    )

                if (failure !== undefined) {
                    const attempts = state.attempts + 1
                    const reason = failure.reason ?? failure.message
                    yield* cursors.recordFailure(consumer, stream, {
                        outboxId: row.id,
                        error: reason,
                        attempts,
                    })
                    if (attempts < MAX_DELIVERY_ATTEMPTS) {
                        return {
                            kind: 'failed',
                            cursor: state.cursor,
                            attempts,
                        }
                    }
                    yield* Effect.logError(
                        `Consumer '${consumer}' dead-lettered '${row.id}' after ${String(attempts)} attempt(s): ${reason}`
                    )
                    yield* deadLetter(reason, attempts)
                    if (!(yield* advance(false, true))) return moved('lost')
                    return moved('dead_lettered')
                }

                // Marker FIRST, cursor second: if the cursor write fails, the next pass sees the
                // marker and skips instead of delivering a second time. The other order could lose
                // the event.
                yield* outbox.markConsumerDelivered(row.id, consumer)
                if (!(yield* advance(true, false))) return moved('lost')
                return moved('delivered')
            })
        }
    }
}
