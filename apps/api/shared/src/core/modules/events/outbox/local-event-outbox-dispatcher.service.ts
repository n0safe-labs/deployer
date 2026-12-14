import { Cause, Context, Effect } from 'effect'

import {
    AppLifecyclePhase,
    type AppLifecycleShape,
} from '@n0safe-labs/lifecycle'

import { coreDomainEventEnvelopeSchema } from '@deployer/contracts-entities'
import { resolveNodeId } from '@deployer/env'
import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import { injectJobTraceContext } from '../../../observability/job-context/job-context'
import {
    extractTraceContext,
    startLinkedSpan,
} from '../../../observability/propagation/propagation'
import { StorageFailure } from '../../database/storage'

import type {
    LocalEventOutboxRepositoryShape,
    OutboxRow,
} from './local-event-outbox.repository'
import type { EventConsumerRegistryShape } from '../consumers/event-consumer-registry'
import type { OutboxCatchUpSummary } from '../consumers/outbox-consumer-catch-up.service'

const POLL_INTERVAL_MS = 3_000
/** Up to one second of spread, so every replica does not claim on the same tick. */
const MAX_POLL_JITTER_MS = 1_000
/** Delivery attempts per row, the first claim included; the row is dead-lettered after the last one fails. */
const MAX_RETRIES = 8

/** The next poll delay: the configured interval plus 0–1000 ms of jitter. */
export function jitteredPollDelayMs(
    baseMs: number,
    random: () => number
): number {
    return baseMs + Math.floor(random() * MAX_POLL_JITTER_MS)
}

export type LocalEventOutboxDispatcherServiceShape = ServiceLifecycleShape & {
    /** Queue a payload; its envelope's event id is lifted into its own column so a duplicate enqueue is rejected. */
    readonly enqueue: (input: {
        topic: string
        payload: Record<string, unknown>
        nodeId?: string | null
    }) => Effect.Effect<void, StorageFailure>
    /**
     * Claim and dispatch one batch. The rows come back FROM the claim, so each is processed without a second read — see
     * `LocalEventOutboxRepository.claimDue`.
     */
    readonly dispatchPending: (
        limit?: number
    ) => Effect.Effect<void, StorageFailure>
}

const resolveNode = (nodeId: string | null): string =>
    nodeId && nodeId.trim().length > 0 ? nodeId : resolveNodeId()

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Store the enqueuing trace in the envelope's own `metadata`.
 *
 * `traceparent` is a reserved key for us; an existing value a producer wrote is
 * kept (it is a deliberate upstream hop, not an accident). With no active span
 * the payload is returned untouched, so an untraced deployment adds no column.
 */
function withOutboxTraceContext(
    payload: Record<string, unknown>
): Record<string, unknown> {
    const metadata = isRecord(payload.metadata) ? payload.metadata : {}
    const traced = injectJobTraceContext(metadata)
    if (traced === metadata) return payload
    return { ...payload, metadata: traced }
}

/** The W3C carrier a stored envelope carries, or an empty one. */
function traceCarrierOf(
    metadata: unknown
): Readonly<Record<string, string | undefined>> {
    if (!isRecord(metadata)) return {}
    return {
        traceparent:
            typeof metadata.traceparent === 'string'
                ? metadata.traceparent
                : undefined,
        tracestate:
            typeof metadata.tracestate === 'string'
                ? metadata.tracestate
                : undefined,
    }
}

/**
 * Format an error including its underlying cause chain.
 *
 * Drizzle's `DrizzleQueryError` only formats `query + params` — the actual database error (e.g. `ECONNREFUSED`, `no such
 * table`, `database is locked`) lives in `error.cause`. Without it, debugging the outbox failure is guesswork.
 */
const describeError = (err: unknown): string => {
    if (!(err instanceof Error)) return String(err)
    const parts: string[] = [err.message]
    let cause: unknown = err.cause
    let depth = 0
    while (cause instanceof Error && depth < 3) {
        parts.push(`cause[${String(depth)}]=${cause.message}`)
        cause = cause.cause
        depth += 1
    }
    return parts.join(' | ')
}

export class LocalEventOutboxDispatcherService extends Context.Service<
    LocalEventOutboxDispatcherService,
    LocalEventOutboxDispatcherServiceShape
>()('shared/LocalEventOutboxDispatcherService') {
    /**
     * Both collaborators are constructor arguments: the shape's channel is
     * `StorageFailure` alone, and `run` is a lifecycle member that cannot yield.
     */
    static readonly live = class LocalEventOutboxDispatcherServiceImpl implements LocalEventOutboxDispatcherServiceShape {
        private readonly pollIntervalMs: number

        constructor(
            private readonly outbox: LocalEventOutboxRepositoryShape,
            private readonly lifecycle: Pick<AppLifecycleShape, 'stateNow'>,
            pollIntervalMs?: number,
            private readonly consumers?: EventConsumerRegistryShape,
            /**
             * Optional cross-replica fan-out: notifying peers that this row is dispatched. Only the id travels; peers read
             * the durable row. Absent in a single-process deployment and in specs.
             */
            private readonly bus?: {
                readonly notify: (
                    eventId: string
                ) => Effect.Effect<void, StorageFailure>
            },
            /**
             * Optional durable consumer catch-up, run at the END of every tick.
             *
             * It is a collaborator rather than a second `run()` so there is exactly one timer: the rows this process
             * claims are delivered by `dispatchClaimed`, and the catch-up fills in what another process dispatched (or
             * what this one missed while it was down). Optional so a spec can construct the dispatcher alone.
             */
            private readonly catchUp?: {
                readonly catchUpAll: () => Effect.Effect<
                    OutboxCatchUpSummary,
                    StorageFailure
                >
            },
            /** Injected by specs so the jitter range is deterministic. */
            private readonly random: () => number = Math.random
        ) {
            this.pollIntervalMs = pollIntervalMs ?? POLL_INTERVAL_MS
        }

        /** Dispatch a row this process already owns (the claim returned the full row: re-reading it would be one extra query per event). */
        private dispatchClaimed(
            row: OutboxRow
        ): Effect.Effect<void, StorageFailure> {
            const { outbox, consumers, bus } = this
            return Effect.gen(function* () {
                const parsed = coreDomainEventEnvelopeSchema.safeParse(
                    row.payload
                )
                if (!parsed.success) {
                    // An invalid envelope will never parse on retry — dead-letter it immediately instead of burning
                    // through the retry budget.
                    yield* outbox.markDeadLetter(row.id, row.retryCount)
                    yield* Effect.logError(
                        `Outbox item '${row.id}' moved to dead-letter: invalid_envelope_schema`
                    )
                    return
                }

                if (
                    yield* outbox.hasSentDuplicateEventId(
                        row.id,
                        parsed.data.eventId
                    )
                ) {
                    yield* outbox.markSent(row.id)
                    return
                }

                // Deliver to every named consumer, then CLOSE the row and only then tell the peers. A consumer failure
                // leaves the row unsent so the retry reaches it again: delivery is at-least-once, and `handle` must be
                // idempotent. The delivery rows make that retry skip consumers that already ran, so it is
                // exactly-once-EFFECTIVE across restarts. Committing before notifying is what keeps a peer from
                // delivering an event this process later retries: a notification can now only name a `sent` row, and a
                // notify that fails never un-sends a row whose consumers already saw it.
                if (consumers !== undefined) {
                    const already = yield* outbox.deliveredConsumers(row.id)
                    // A durable queue breaks the synchronous context, so the stored
                    // carrier is a LINK on the dispatch span, not a parent: the publish
                    // is not the child of the request that enqueued it.
                    const dispatchSpan = startLinkedSpan(
                        'outbox.publish',
                        {
                            'messaging.system': 'deployer.outbox',
                            'messaging.destination.name': row.topic,
                            'messaging.message.id': parsed.data.eventId,
                        },
                        extractTraceContext(
                            traceCarrierOf(parsed.data.metadata)
                        )
                    )
                    yield* consumers
                        .publish(parsed.data, {
                            skip: already,
                            delivered: (consumer) =>
                                outbox.markConsumerDelivered(row.id, consumer),
                        })
                        .pipe(
                            Effect.mapError(
                                (cause) => new StorageFailure({ cause })
                            ),
                            Effect.onExit(() =>
                                Effect.sync(() => {
                                    dispatchSpan.end()
                                })
                            )
                        )
                }

                const committed = yield* outbox.markSent(row.id)
                if (!committed) {
                    // The lease expired mid-dispatch and another claimant owns the row now. It will deliver and commit
                    // it; this attempt must not notify a second time.
                    yield* Effect.logWarning(
                        `Outbox item '${row.id}' was reclaimed by another dispatcher before commit; not notifying`
                    )
                    return
                }

                if (bus !== undefined) {
                    yield* bus
                        .notify(parsed.data.eventId)
                        .pipe(
                            Effect.catchCause((cause) =>
                                Effect.logWarning(
                                    `Outbox item '${row.id}' committed but peers were not notified: ${describeError(Cause.squash(cause))}`
                                )
                            )
                        )
                }
            }).pipe(
                // `catchCause`, not `catch`: a consumer that THROWS (a defect) must spend an attempt too, or the row
                // would sit leased until the lease expires and the retry loop would never see it. An interrupt is not a
                // failed attempt: shutdown leaves the row to the lease instead of burning its budget.
                Effect.catchCause((cause) =>
                    Cause.hasInterrupts(cause)
                        ? Effect.failCause(cause)
                        : this.recordFailure(row, Cause.squash(cause))
                )
            )
        }

        /** Spend one attempt with backoff, or dead-letter once the budget is gone. Never fails the batch. */
        private recordFailure(
            row: OutboxRow,
            error: unknown
        ): Effect.Effect<void> {
            const { outbox } = this
            return Effect.gen(function* () {
                const reason = describeError(error)
                const outcome = yield* outbox.scheduleRetry(
                    row.id,
                    row.retryCount,
                    MAX_RETRIES
                )
                if (outcome === 'dead_letter')
                    yield* Effect.logError(
                        `Outbox item '${row.id}' moved to dead-letter after ${String(row.retryCount)} attempt(s): ${reason}`
                    )
                else if (outcome === 'lease_lost')
                    yield* Effect.logWarning(
                        `Outbox item '${row.id}' failed after its lease expired; the new claimant owns it: ${reason}`
                    )
                else
                    yield* Effect.logWarning(
                        `Outbox dispatch retry scheduled for '${row.id}': ${reason}`
                    )
            }).pipe(
                // A failing reschedule must not abort the rest of the batch: the lease hands the row back anyway.
                // An interrupt is shutdown, not a reschedule failure, and is not worth a log line.
                Effect.catchCause((cause) =>
                    Cause.hasInterrupts(cause)
                        ? Effect.void
                        : Effect.logError(
                              `Outbox item '${row.id}' could not be rescheduled; the lease will reclaim it: ${describeError(Cause.squash(cause))}`
                          )
                )
            )
        }

        enqueue(input: {
            topic: string
            payload: Record<string, unknown>
            nodeId?: string | null
        }): Effect.Effect<void, StorageFailure> {
            const { outbox } = this
            return Effect.suspend(() => {
                // The enqueuing span is stored in the envelope's metadata so a durable
                // row can be linked back to the request that produced it.
                const payload = withOutboxTraceContext(input.payload)
                // Lift the envelope's eventId into its own column so the unique index can reject a duplicate enqueue.
                // A payload that is not a valid envelope keeps a null id: it will be dead-lettered on dispatch, and nulls
                // are exempt from the partial unique index.
                const parsed = coreDomainEventEnvelopeSchema.safeParse(payload)
                return outbox.enqueue({
                    ...input,
                    payload,
                    nodeId: resolveNode(input.nodeId ?? null),
                    eventId: parsed.success ? parsed.data.eventId : null,
                })
            })
        }

        /**
         * Claim and dispatch one batch, oldest first. The rows come back FROM the claim, so each is processed without a
         * second read — see `LocalEventOutboxRepository.claimDue`.
         *
         * A delivery failure never escapes `dispatchClaimed` (only an interrupt does), so one row cannot abort the batch
         * and strand the rows behind it: each failure spends an attempt on ITS row only, and the next poll picks up
         * whatever is still pending.
         */
        dispatchPending(limit = 50): Effect.Effect<void, StorageFailure> {
            const { outbox } = this
            return Effect.gen({ self: this }, function* () {
                const claimed = yield* outbox.claimDue(limit, resolveNode(null))
                for (const row of claimed) yield* this.dispatchClaimed(row)
            })
        }

        // The runner owns the fiber and interrupts it at shutdown.
        run(): Effect.Effect<never> {
            const { lifecycle, pollIntervalMs, random } = this
            return Effect.forever(
                Effect.suspend(() =>
                    Effect.sleep(jitteredPollDelayMs(pollIntervalMs, random))
                ).pipe(
                    Effect.andThen(
                        Effect.suspend(() => {
                            // Only dispatch once the application has reached a phase where the global database pool is
                            // guaranteed to point at a real URL. `isInitialized` alone is NOT sufficient: GlobalDatabaseModule
                            // creates a placeholder pool (empty connection string) at module init when no URL is in SQLite yet,
                            // and the orchestrator resolves the real URL later. Polling against the placeholder pool fails
                            // every 3s until the orchestrator finishes. READY (or DEGRADED: the pool exists but had transient
                            // failures) implies the pool was re-pointed at the real database.
                            const phase = lifecycle.stateNow().phase
                            if (
                                phase !== AppLifecyclePhase.READY &&
                                phase !== AppLifecyclePhase.DEGRADED
                            )
                                return Effect.void
                            return this.dispatchPending().pipe(
                                Effect.catch((err) =>
                                    Effect.logWarning(
                                        `dispatchPending error (will retry): ${describeError(err.cause ?? err)}`
                                    )
                                ),
                                // The durable catch-up runs AFTER the claim: it is what reaches
                                // events another process dispatched, and a failure there must never
                                // undo the rows this tick already committed.
                                Effect.andThen(
                                    this.catchUp === undefined
                                        ? Effect.void
                                        : this.catchUp.catchUpAll().pipe(
                                              Effect.asVoid,
                                              Effect.catch((err) =>
                                                  Effect.logWarning(
                                                      `consumer catch-up error (will retry): ${describeError(err.cause ?? err)}`
                                                  )
                                              )
                                          )
                                )
                            )
                        })
                    )
                )
            )
        }
    }
}
