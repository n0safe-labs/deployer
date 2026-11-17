import { Context, Effect } from 'effect'

import {
    AppLifecyclePhase,
    type AppLifecycleShape,
} from '@n0safe-labs/lifecycle'

import { coreDomainEventEnvelopeSchema } from '@deployer/contracts-entities'
import { resolveNodeId } from '@deployer/env'
import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import { StorageFailure } from '../../database/storage'

import type {
    LocalEventOutboxRepositoryShape,
    OutboxRow,
} from './local-event-outbox.repository'
import type { EventConsumerRegistryShape } from '../consumers/event-consumer-registry'

const POLL_INTERVAL_MS = 3_000
const MAX_RETRIES = 8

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
            }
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

                // Deliver to every named consumer, then close the row. A consumer failure leaves the row unsent so the
                // retry reaches it again: delivery is at-least-once, and `handle` must be idempotent. The delivery rows
                // make that retry skip consumers that already ran, so it is exactly-once-EFFECTIVE across restarts.
                const deliver =
                    consumers === undefined
                        ? Effect.void
                        : Effect.gen(function* () {
                              const already = yield* outbox.deliveredConsumers(
                                  row.id
                              )
                              return yield* consumers.publish(parsed.data, {
                                  skip: already,
                                  delivered: (consumer) =>
                                      outbox.markConsumerDelivered(
                                          row.id,
                                          consumer
                                      ),
                              })
                          }).pipe(
                              Effect.mapError(
                                  (cause) => new StorageFailure({ cause })
                              )
                          )
                // Local consumers first, then tell the other replicas. A notify failure keeps the row unsent so the
                // retry reaches it again; consumers are idempotent (see `EventConsumer`).
                const fanOut =
                    bus === undefined
                        ? deliver
                        : deliver.pipe(
                              Effect.andThen(bus.notify(parsed.data.eventId))
                          )
                yield* fanOut.pipe(
                    Effect.andThen(outbox.markSent(row.id)),
                    Effect.catch((error) =>
                        Effect.gen(function* () {
                            const reason = describeError(error)
                            const outcome = yield* outbox.scheduleRetry(
                                row.id,
                                row.retryCount,
                                MAX_RETRIES
                            )
                            if (outcome === 'retry')
                                yield* Effect.logWarning(
                                    `Outbox dispatch retry scheduled for '${row.id}': ${reason}`
                                )
                            else
                                yield* Effect.logError(
                                    `Outbox item '${row.id}' moved to dead-letter: ${reason}`
                                )
                        })
                    )
                )
            })
        }

        enqueue(input: {
            topic: string
            payload: Record<string, unknown>
            nodeId?: string | null
        }): Effect.Effect<void, StorageFailure> {
            const { outbox } = this
            return Effect.suspend(() => {
                // Lift the envelope's eventId into its own column so the unique index can reject a duplicate enqueue.
                // A payload that is not a valid envelope keeps a null id: it will be dead-lettered on dispatch, and nulls
                // are exempt from the partial unique index.
                const parsed = coreDomainEventEnvelopeSchema.safeParse(
                    input.payload
                )
                return outbox.enqueue({
                    ...input,
                    nodeId: resolveNode(input.nodeId ?? null),
                    eventId: parsed.success ? parsed.data.eventId : null,
                })
            })
        }

        /**
         * Claim and dispatch one batch. The rows come back FROM the claim, so
         * each is processed without a second read — see
         * `LocalEventOutboxRepository.claimDue`.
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
            const { lifecycle, pollIntervalMs } = this
            return Effect.forever(
                Effect.sleep(pollIntervalMs).pipe(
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
                                )
                            )
                        })
                    )
                )
            )
        }
    }
}
