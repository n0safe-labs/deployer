import { Context, Effect, Stream } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import type { PostgresEventBusShape } from './postgres-event-bus.service'
import type { EventConsumerRegistryShape } from '../consumers/event-consumer-registry'

/** How long to wait before re-listening after the notification connection fails. */
const RECONNECT_MS = 5_000

export type OutboxEventBridgeShape = ServiceLifecycleShape

/**
 * Delivers events dispatched by OTHER replicas to this replica's named consumers.
 *
 * The outbox dispatcher already delivers its own rows locally; this is the other half of `ARCH-067`: an event emitted on
 * replica B reaches the consumer registered on replica A, because B notifies and A reads the durable row. Without it a
 * consumer only ever sees the events of the process it lives in — the reason replicas > 1 could not be a deployment.
 */
export class OutboxEventBridge extends Context.Service<
    OutboxEventBridge,
    OutboxEventBridgeShape
>()('shared/OutboxEventBridge') {
    static readonly live = class OutboxEventBridgeImpl implements OutboxEventBridgeShape {
        constructor(
            private readonly bus: PostgresEventBusShape,
            private readonly consumers: EventConsumerRegistryShape
        ) {}

        run(): ReturnType<NonNullable<OutboxEventBridgeShape['run']>> {
            return Effect.forever(
                this.bus.subscribe().pipe(
                    Stream.runForEach((event) =>
                        // A failing consumer must not end the bridge for every later event: the row is durable, and the
                        // consumer is responsible for its own idempotency (same contract as the local dispatcher).
                        this.consumers
                            .publish(event)
                            .pipe(
                                Effect.catchCause((cause) =>
                                    Effect.logWarning(
                                        `Cross-replica consumer delivery failed for '${event.eventId}': ${String(cause)}`
                                    )
                                )
                            )
                    ),
                    Effect.catch((error) =>
                        Effect.logWarning(
                            `Event listener stopped; re-listening in ${String(RECONNECT_MS)}ms: ${String(error)}`
                        ).pipe(Effect.andThen(Effect.sleep(RECONNECT_MS)))
                    )
                )
            )
        }
    }
}
