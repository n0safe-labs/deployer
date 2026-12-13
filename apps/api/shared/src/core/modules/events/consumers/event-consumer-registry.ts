import { Cause, Context, Effect } from 'effect'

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

/**
 * One consumer refused (or crashed on) an event; the outbox keeps the row for a retry.
 *
 * `reason` carries the squashed cause. The typed error alone names WHO failed, which is all the
 * dispatcher needs to spend an attempt, but the consumer catch-up writes a dead letter's `error`
 * column from here — without it the dead letter would only say "failed", not why.
 */
export class EventConsumerFailed extends domainError(
    'EventConsumerFailed',
    'dependency_missing'
)<{
    readonly consumer: string
    readonly eventId: string
    readonly reason?: string
}>() {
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
    /** Whether a consumer with this name is registered. The catch-up uses it before it reads a cursor. */
    readonly has: (name: string) => boolean
    /**
     * Deliver one event to ONE named consumer.
     *
     * This is what the durable catch-up calls: `publish` is the fan-out the dispatcher uses for the
     * rows it claimed, and this is the same delivery for a row another process already dispatched.
     * An unregistered name is a `EventConsumerFailed` rather than a silent no-op: a cursor that
     * advances past events nobody handled would be a lie.
     */
    readonly handleOne: (
        name: string,
        event: CoreDomainEventEnvelope
    ) => Effect.Effect<void, EventConsumerFailed>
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
 * Registration is still in-process (a consumer is code), but its POSITION is not: `OBS-002` moved the
 * cursor into `event_consumer_cursors`, so a consumer that was down catches up from the outbox and a
 * restart resumes where it stopped. The registry only answers "who is registered" and "deliver this
 * event to this one"; the ordering, retries and dead-lettering live in `OutboxConsumerCatchUp`.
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

        has(name: string): boolean {
            return this.consumers.some((consumer) => consumer.name === name)
        }

        handleOne(
            name: string,
            event: CoreDomainEventEnvelope
        ): Effect.Effect<void, EventConsumerFailed> {
            const consumer = this.consumers.find(
                (candidate) => candidate.name === name
            )
            if (consumer === undefined) {
                return Effect.fail(
                    new EventConsumerFailed({
                        consumer: name,
                        eventId: event.eventId,
                        reason: 'consumer_not_registered',
                    })
                )
            }
            return this.deliver(consumer, event)
        }

        publish(
            event: CoreDomainEventEnvelope,
            options: PublishOptions = {}
        ): Effect.Effect<void, EventConsumerFailed> {
            const skip = new Set(options.skip ?? [])
            return Effect.forEach(
                this.consumers.filter(({ name }) => !skip.has(name)),
                (consumer) =>
                    this.deliver(consumer, event).pipe(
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
                        )
                    ),
                { discard: true }
            )
        }

        /**
         * One consumer's delivery. Shared by `publish` and `handleOne` so both log and fail the same way:
         * an interrupt is shutdown, not a consumer failure, and must keep unwinding instead of spending an
         * attempt or writing a dead letter.
         */
        private deliver(
            consumer: EventConsumer,
            event: CoreDomainEventEnvelope
        ): Effect.Effect<void, EventConsumerFailed> {
            return consumer.handle(event).pipe(
                Effect.catchCause((cause) => {
                    if (Cause.hasInterrupts(cause)) {
                        // An interrupt is shutdown, not a consumer failure: keep unwinding instead
                        // of spending an attempt or writing a dead letter. The cast restores the
                        // `never` error of an interrupt cause, which `unknown` would widen.
                        return Effect.failCause(cause as Cause.Cause<never>)
                    }
                    const reason = String(Cause.squash(cause))
                    return Effect.logError(
                        `consumer '${consumer.name}' failed on '${event.eventId}': ${reason}`
                    ).pipe(
                        Effect.andThen(Effect.logDebug(String(cause))),
                        Effect.andThen(
                            Effect.fail(
                                new EventConsumerFailed({
                                    consumer: consumer.name,
                                    eventId: event.eventId,
                                    reason,
                                })
                            )
                        )
                    )
                })
            )
        }
    }
}
