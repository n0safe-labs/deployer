import { randomUUID } from 'node:crypto'

import { Cause, Context, Effect, Stream } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import type { HealthRegistryShape } from './health-registry.service'
import type { HealthSnapshot } from './types'

/** What the subscriber may publish; structural so the health package does not depend on the outbox's class. */
export type HealthEventPublisher = {
    readonly enqueue: (input: {
        readonly topic: string
        readonly payload: Record<string, unknown>
    }) => Effect.Effect<void, unknown>
}

export type HealthTransitionSubscriberShape = Pick<ServiceLifecycleShape, 'run'>

/**
 * The `changes` consumer: turns a health transition into a log line and one outbox event.
 *
 * ── WHY A SUBSCRIBER AND NOT THE SSE CONTROLLER ─────────────────────────────
 * `registry.changes` is lazy: nothing happens unless someone reads it, and the only reader was the
 * SSE endpoint. A dependency could go down while nobody was watching and no record existed. This
 * subscribes at boot, so a transition is always logged and always offered to the bus.
 *
 * ── PUBLISHING IS BEST-EFFORT ───────────────────────────────────────────────
 * A logging or database failure must not kill the subscriber (the next transition would be lost).
 * `run` catches every cause and keeps reading.
 */
export class HealthTransitionSubscriber extends Context.Service<
    HealthTransitionSubscriber,
    HealthTransitionSubscriberShape
>()('shared/HealthTransitionSubscriber') {
    static readonly live = class HealthTransitionSubscriberImpl implements HealthTransitionSubscriberShape {
        constructor(
            private readonly registry: Pick<HealthRegistryShape, 'changes'>,
            private readonly publisher: HealthEventPublisher | null,
            private readonly serviceName: string = process.env.SERVICE_NAME ??
                process.env.OTEL_SERVICE_NAME ??
                'unknown-service',
            private readonly now: () => Date = () => new Date()
        ) {}

        run(): Effect.Effect<void> {
            return Stream.runForEach(this.registry.changes, (snapshot) =>
                this.publish(snapshot).pipe(
                    Effect.catchCause((cause) =>
                        Effect.logWarning(
                            `health transition sink failed: ${Cause.pretty(cause)}`
                        )
                    )
                )
            )
        }

        private publish(snapshot: HealthSnapshot): Effect.Effect<void> {
            // This snapshot is the PROCESS's own dependency health, not a deployed project
            // service. `service.down` belongs to fleet's probe; reusing it made the tier's
            // own memory/disk transitions appear in the /projects attention inbox.
            const eventType =
                snapshot.status === 'up'
                    ? 'platform.health.up'
                    : 'platform.health.down'
            const changed = snapshot.indicators
                .filter((indicator) => indicator.status !== 'up')
                .map((indicator) => indicator.name)
            const message = `${this.serviceName} ${eventType} (${changed.length === 0 ? 'all indicators up' : changed.join(', ')})`

            return Effect.gen({ self: this }, function* () {
                yield* snapshot.status === 'up'
                    ? Effect.logInfo(message)
                    : Effect.logWarning(message)

                if (this.publisher === null) return

                const envelope = {
                    eventId: randomUUID(),
                    aggregateType: 'service',
                    aggregateId: this.serviceName,
                    eventType,
                    version: '1',
                    occurredAt: this.now().toISOString(),
                    payload: {
                        service: this.serviceName,
                        status: snapshot.status,
                        indicators: snapshot.indicators.map(
                            ({ name, status, message }) => ({
                                name,
                                status,
                                ...(message === undefined ? {} : { message }),
                            })
                        ),
                    },
                }
                yield* this.publisher
                    .enqueue({
                        topic: eventType,
                        payload: envelope,
                    })
                    .pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `health event publish failed: ${Cause.pretty(cause)}`
                            )
                        )
                    )
            })
        }
    }
}
