import { Context, Effect, Queue, Stream } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'

import { StorageFailure } from '../../database/storage'

import type { LocalEventOutboxRepositoryShape } from '../outbox/local-event-outbox.repository'
import type { Pool } from 'pg'

/** The LISTEN/NOTIFY channel every replica watches. */
export const DOMAIN_EVENT_CHANNEL = 'deployer_domain_events'

/**
 * Small, at-most-once hints for work that recomputes its own durable state.
 *
 * A wake-up is not an event: nothing is lost if a replica is not listening, because the
 * receiver re-reads the database. That is what lets a scheduler sleep until the next due
 * occurrence instead of polling, while still reacting to a schedule edited on a peer.
 */
export const DOMAIN_WAKEUP_CHANNEL = 'deployer_domain_wakeups'

/** The one outbox read this bus needs: the row a notification names. */
export type EventRowLookup = Pick<
    LocalEventOutboxRepositoryShape,
    'findByEventId'
>

export type PostgresEventBusShape = {
    /**
     * Tell the OTHER replicas that an outbox row was dispatched. Only the event id travels: the durable row is the
     * payload, and keeping the notification small avoids the 8000-byte NOTIFY limit.
     */
    readonly notify: (eventId: string) => Effect.Effect<void, StorageFailure>
    /** Every dispatched event of another replica, as it arrives. The outbox row is the source of truth. */
    readonly subscribe: () => Stream.Stream<
        CoreDomainEventEnvelope,
        StorageFailure
    >
    /** Ring every replica's doorbell. A lost signal costs one recomputation at the next due time, never state. */
    readonly notifyWake: (signal: string) => Effect.Effect<void, StorageFailure>
    /** Wake-up signals other replicas published, as they arrive. */
    readonly wakeups: () => Stream.Stream<string, StorageFailure>
}

/**
 * Cross-replica fan-out over Postgres LISTEN/NOTIFY.
 *
 * ── WHY NOTIFY CARRIES ONLY THE ID ──────────────────────────────────────────
 * `pg_notify` payloads cap at 8000 bytes, and a domain envelope legitimately carries logs and manifests. Sending the id
 * and re-reading the outbox row keeps the wire tiny and makes the DATABASE the payload's single copy — a notification
 * can be lost without losing the event, because the row is still there.
 *
 * ── WHY A DEDICATED CONNECTION ──────────────────────────────────────────────
 * LISTEN is session state: the notifications arrive on the connection that issued it, so the pool cannot be used
 * (`pool.query` may hand each statement a different session). The listener keeps one client for the stream's lifetime.
 *
 * ── CEILING ─────────────────────────────────────────────────────────────────
 * Delivery is at-most-once per replica: a replica that is not listening when the notification fires misses it. The
 * outbox retry covers the emitting replica; durable per-consumer cursors (`ARCH-062`) are what would let a late replica
 * catch up.
 */
export class PostgresEventBus extends Context.Service<
    PostgresEventBus,
    PostgresEventBusShape
>()('shared/PostgresEventBus') {
    static readonly live = class PostgresEventBusImpl implements PostgresEventBusShape {
        constructor(
            private readonly pool: Pool,
            private readonly nodeId: string,
            private readonly outbox: EventRowLookup
        ) {}

        notify(eventId: string): ReturnType<PostgresEventBusShape['notify']> {
            // `pg_notify` runs on any pooled statement: the function itself has no session state.
            return Effect.tryPromise({
                try: () =>
                    this.pool.query('SELECT pg_notify($1, $2)', [
                        DOMAIN_EVENT_CHANNEL,
                        eventId,
                    ]),
                catch: (cause) => new StorageFailure({ cause }),
            }).pipe(Effect.asVoid)
        }

        notifyWake(
            signal: string
        ): ReturnType<PostgresEventBusShape['notifyWake']> {
            return Effect.tryPromise({
                try: () =>
                    this.pool.query('SELECT pg_notify($1, $2)', [
                        DOMAIN_WAKEUP_CHANNEL,
                        signal,
                    ]),
                catch: (cause) => new StorageFailure({ cause }),
            }).pipe(Effect.asVoid)
        }

        subscribe(): ReturnType<PostgresEventBusShape['subscribe']> {
            return Stream.callback<CoreDomainEventEnvelope, StorageFailure>(
                (queue) =>
                    Effect.gen({ self: this }, function* () {
                        const client = yield* Effect.tryPromise({
                            try: () => this.pool.connect(),
                            catch: (cause) => new StorageFailure({ cause }),
                        })

                        const handle = (message: { payload?: string }) => {
                            const eventId = message.payload
                            if (eventId === undefined || eventId === '') return
                            void Effect.runPromise(
                                this.outbox.findByEventId(eventId)
                            )
                                .then((row) => {
                                    // Our own row was already delivered to our consumers; the notification is for peers.
                                    // Only a COMMITTED row travels: a dispatcher notifies after `markSent`, so a row
                                    // that is still `dispatching` (or was dead-lettered) is not a domain event yet.
                                    if (
                                        row === null ||
                                        row.nodeId === this.nodeId ||
                                        row.state !== 'sent'
                                    )
                                        return
                                    // The dispatcher validated this row when it accepted it.
                                    Queue.offerUnsafe(
                                        queue,
                                        row.payload as CoreDomainEventEnvelope
                                    )
                                })
                                .catch(() => undefined)
                        }

                        client.on('notification', handle)
                        yield* Effect.tryPromise({
                            try: () =>
                                client.query(`LISTEN ${DOMAIN_EVENT_CHANNEL}`),
                            catch: (cause) => new StorageFailure({ cause }),
                        }).pipe(
                            Effect.tapError(() =>
                                Effect.sync(() => {
                                    client.release()
                                })
                            )
                        )

                        yield* Effect.addFinalizer(() =>
                            Effect.sync(() => {
                                client.removeListener('notification', handle)
                                client.release()
                            })
                        )
                    })
            )
        }

        wakeups(): ReturnType<PostgresEventBusShape['wakeups']> {
            return Stream.callback<string, StorageFailure>((queue) =>
                Effect.gen({ self: this }, function* () {
                    const client = yield* Effect.tryPromise({
                        try: () => this.pool.connect(),
                        catch: (cause) => new StorageFailure({ cause }),
                    })

                    const handle = (message: { payload?: string }) => {
                        if (
                            message.payload === undefined ||
                            message.payload === ''
                        )
                            return
                        Queue.offerUnsafe(queue, message.payload)
                    }

                    client.on('notification', handle)

                    // Release on every exit path, including an interrupt during LISTEN.
                    yield* Effect.addFinalizer(() =>
                        Effect.sync(() => {
                            client.removeListener('notification', handle)
                            client.release()
                        })
                    )

                    yield* fromAbortable(
                        async (signal) => {
                            // pg has no AbortSignal; stop at the call's boundaries.
                            signal.throwIfAborted()
                            const result = await client.query(
                                `LISTEN ${DOMAIN_WAKEUP_CHANNEL}`
                            )
                            signal.throwIfAborted()
                            return result
                        },
                        (cause) => new StorageFailure({ cause })
                    )
                })
            )
        }
    }
}
