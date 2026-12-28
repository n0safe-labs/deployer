import { Context, Effect, Stream } from 'effect'

import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'

import { StorageFailure } from '../../database/storage'

import type {
    LocalEventOutboxRepositoryShape,
    OutboxRow,
} from '../outbox/local-event-outbox.repository'

/** The full PgClient service shape (`PgClient` + `SqlClient`). */
type PgClientShape = Context.Service.Shape<
    typeof import('@effect/sql-pg/PgClient').PgClient
>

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
 * ── WHY A DEDICATED SESSION ─────────────────────────────────────────────────
 * LISTEN is session state: the notifications arrive on the connection that issued it, so a pooled statement cannot be
 * used. The Effect `PgClient.listen` holds a dedicated connection inside its scope for the stream's lifetime.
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
            private readonly client: PgClientShape,
            private readonly nodeId: string,
            private readonly outbox: EventRowLookup
        ) {}

        notify(eventId: string): ReturnType<PostgresEventBusShape['notify']> {
            // `pg_notify` runs on any pooled statement: the function itself has no session state.
            return this.client
                .notify(DOMAIN_EVENT_CHANNEL, eventId)
                .pipe(Effect.mapError((cause) => new StorageFailure({ cause })))
        }

        notifyWake(
            signal: string
        ): ReturnType<PostgresEventBusShape['notifyWake']> {
            return this.client
                .notify(DOMAIN_WAKEUP_CHANNEL, signal)
                .pipe(Effect.mapError((cause) => new StorageFailure({ cause })))
        }

        subscribe(): ReturnType<PostgresEventBusShape['subscribe']> {
            return Stream.unwrap(
                Effect.gen({ self: this }, function* () {
                    const notifications = yield* this.client
                        .listen(DOMAIN_EVENT_CHANNEL)
                        .pipe(
                            Effect.mapError(
                                (cause) => new StorageFailure({ cause })
                            )
                        )

                    return Stream.fromQueue(notifications).pipe(
                        Stream.mapError(
                            (cause) => new StorageFailure({ cause })
                        ),
                        Stream.filter((notification) => {
                            const payload: string | undefined =
                                notification.payload
                            return payload !== undefined && payload !== ''
                        }),
                        Stream.mapEffect((notification) =>
                            this.outbox
                                .findByEventId(notification.payload)
                                .pipe(
                                    Effect.catch(() => Effect.succeed(null))
                                )
                        ),
                        Stream.filter(
                            (row): row is OutboxRow =>
                                row !== null &&
                                row.nodeId !== this.nodeId &&
                                row.state === 'sent'
                        ),
                        // The dispatcher validated this row when it accepted it.
                        Stream.map(
                            (row) => row.payload as CoreDomainEventEnvelope
                        )
                    )
                })
            )
        }

        wakeups(): ReturnType<PostgresEventBusShape['wakeups']> {
            return Stream.unwrap(
                Effect.gen({ self: this }, function* () {
                    const notifications = yield* this.client
                        .listen(DOMAIN_WAKEUP_CHANNEL)
                        .pipe(
                            Effect.mapError(
                                (cause) => new StorageFailure({ cause })
                            )
                        )

                    return Stream.fromQueue(notifications).pipe(
                        Stream.mapError(
                            (cause) => new StorageFailure({ cause })
                        ),
                        Stream.map((notification) => notification.payload),
                        Stream.filter((payload) => payload !== '')
                    )
                })
            )
        }
    }
}
