import { Context, Effect } from 'effect'

import { domainError } from '@n0safe-labs/effect-core'

import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'

/** A named subscriber of the outbox. `handle` MUST be idempotent: delivery is at-least-once. */
export type EventConsumer = {
    readonly name: string
    readonly handle: (
        event: CoreDomainEventEnvelope
    ) => Effect.Effect<void, unknown>
}

/** Two consumers with the same name would make a delivery ambiguous. */
export class EventConsumerAlreadyRegistered extends domainError(
    'EventConsumerAlreadyRegistered',
    'validation'
)<{ readonly name: string }>() {
    override publicMessage() {
        return `Event consumer '${this.name}' is already registered`
    }
}

/** One consumer refused (or crashed on) an event; the outbox keeps the row for a retry. */
export class EventConsumerFailed extends domainError(
    'EventConsumerFailed',
    'dependency_missing'
)<{ readonly consumer: string; readonly eventId: string }>() {
    override publicMessage() {
        return `Event consumer '${this.consumer}' failed on event '${this.eventId}'`
    }
}

export type PublishOptions = {
    /** Consumers that already handled this event (durable cursor rows). */
    readonly skip?: readonly string[]
    /** Called after one consumer's `handle` succeeds, so the caller can persist its cursor. */
    readonly delivered?: (consumer: string) => Effect.Effect<void, unknown>
}

export type EventConsumerRegistryShape = {
    readonly register: (
        consumer: EventConsumer
    ) => Effect.Effect<void, EventConsumerAlreadyRegistered>
    /** Registered names, in registration order. */
    readonly names: readonly string[]
    /**
     * Deliver one event to every registered consumer, in order.
     *
     * Not atomic: consumers that already handled the event before a later one failed are not rolled back. That is why
     * `handle` must be idempotent — the outbox retries the whole row.
     */
    readonly publish: (
        event: CoreDomainEventEnvelope,
        options?: PublishOptions
    ) => Effect.Effect<void, EventConsumerFailed>
}

/**
 * The named consumers of the event outbox.
 *
 * ── CEILING ─────────────────────────────────────────────────────────────────
 * The registry is in-process: a consumer that is down when an event is published misses it, and a restart does not
 * replay anything. Durable per-consumer cursors (`OBS-002`) need a cursor table keyed by consumer + stream; until then
 * subscribe a process that is always up, and keep `handle` idempotent.
 */
export class EventConsumerRegistry extends Context.Service<
    EventConsumerRegistry,
    EventConsumerRegistryShape
>()('shared/EventConsumerRegistry') {
    static readonly live = class EventConsumerRegistryImpl implements EventConsumerRegistryShape {
        private readonly consumers: EventConsumer[] = []

        register(
            consumer: EventConsumer
        ): Effect.Effect<void, EventConsumerAlreadyRegistered> {
            return Effect.suspend(() => {
                if (this.consumers.some(({ name }) => name === consumer.name)) {
                    return Effect.fail(
                        new EventConsumerAlreadyRegistered({
                            name: consumer.name,
                        })
                    )
                }
                this.consumers.push(consumer)
                return Effect.void
            })
        }

        get names(): readonly string[] {
            return this.consumers.map(({ name }) => name)
        }

        publish(
            event: CoreDomainEventEnvelope,
            options: PublishOptions = {}
        ): Effect.Effect<void, EventConsumerFailed> {
            const skip = new Set(options.skip ?? [])
            return Effect.forEach(
                this.consumers.filter(({ name }) => !skip.has(name)),
                (consumer) =>
                    consumer.handle(event).pipe(
                        Effect.andThen(
                            options.delivered === undefined
                                ? Effect.void
                                : options
                                      .delivered(consumer.name)
                                      .pipe(
                                          Effect.catchCause((cause) =>
                                              Effect.logWarning(
                                                  `consumer '${consumer.name}' handled '${event.eventId}' but its cursor was not saved: ${String(cause)}`
                                              )
                                          )
                                      )
                        ),
                        Effect.catchCause((cause) =>
                            Effect.logError(
                                `consumer '${consumer.name}' failed on '${event.eventId}'`
                            ).pipe(
                                Effect.andThen(Effect.logDebug(String(cause))),
                                Effect.andThen(
                                    Effect.fail(
                                        new EventConsumerFailed({
                                            consumer: consumer.name,
                                            eventId: event.eventId,
                                        })
                                    )
                                )
                            )
                        )
                    ),
                { discard: true }
            )
        }
    }
}
