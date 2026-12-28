import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'
import {
    EventConsumerFailed,
    EventConsumerRegistry,
} from '@deployer/shared/core/modules/events/consumers/event-consumer-registry'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage'

import {
    registerWebhookEventConsumer,
    WEBHOOK_EVENT_CONSUMER_NAME,
} from './webhooks.consumer'

const event = (): CoreDomainEventEnvelope => ({
    eventId: '44444444-4444-4444-8444-444444444444',
    aggregateType: 'deployment',
    aggregateId: 'deployment-1',
    eventType: 'deployment.failed',
    version: '1',
    occurredAt: '2026-12-08T12:00:00.000Z',
    payload: { deploymentId: 'deployment-1' },
})

describe('webhook event consumer', () => {
    it('registers under the runtime name and forwards every envelope', async () => {
        const registry = new EventConsumerRegistry.live()
        const record = vi.fn(() => Effect.void)
        Effect.runSync(registerWebhookEventConsumer(registry, { record }))

        expect(registry.names).toContain(WEBHOOK_EVENT_CONSUMER_NAME)
        const envelope = event()
        await Effect.runPromise(registry.publish(envelope))
        expect(record).toHaveBeenCalledWith(envelope)
    })

    it('fails the consumer when persisting the delivery row fails, so the outbox retries', async () => {
        const registry = new EventConsumerRegistry.live()
        Effect.runSync(
            registerWebhookEventConsumer(registry, {
                record: () =>
                    Effect.fail(
                        new StorageFailure({
                            cause: new Error('database down'),
                        })
                    ),
            })
        )
        await expect(
            Effect.runPromise(registry.publish(event()))
        ).rejects.toBeInstanceOf(EventConsumerFailed)
    })
})
