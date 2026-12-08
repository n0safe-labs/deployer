import { Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'
import type { EventConsumerRegistryShape } from '@deployer/shared/core/modules/events/consumers/event-consumer-registry'

import type { WebhookDispatcherShape } from './webhooks.dispatcher'

export const WEBHOOK_EVENT_CONSUMER_NAME = 'runtime.webhooks'

/**
 * Subscribes outbound webhooks to the transactional outbox.
 *
 * `record` only persists delivery rows; the dispatcher sends them later. A
 * persistence failure is rethrown so the outbox retries the event with its own
 * backoff; the unique `(subscription, event)` row makes that retry idempotent.
 */
export function registerWebhookEventConsumer(
    consumers: EventConsumerRegistryShape,
    dispatcher: Pick<WebhookDispatcherShape, 'record'>
): Effect.Effect<void, unknown> {
    return consumers.register({
        name: WEBHOOK_EVENT_CONSUMER_NAME,
        handle: (event: CoreDomainEventEnvelope) =>
            fromAbortable(
                (signal) => dispatcher.record(event, signal),
                (error) => error
            ),
    })
}
