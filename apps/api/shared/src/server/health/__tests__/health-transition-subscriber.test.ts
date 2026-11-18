import { Effect, Stream } from 'effect'
import { describe, expect, it } from 'vitest'

import { HealthTransitionSubscriber } from '../health-transition-subscriber'

import type { HealthSnapshot } from '../types'

const snapshot = (status: 'up' | 'down'): HealthSnapshot => ({
    status,
    info: {},
    error: {},
    details: {},
    indicators: [
        {
            name: 'database',
            status: status === 'up' ? 'up' : 'down',
            latencyMs: 3,
            ...(status === 'down' ? { message: 'connection refused' } : {}),
        },
    ],
    checkedAt: '2026-10-27T12:00:00.000Z',
    durationMs: 3,
})

const subscriberOf = (
    status: 'up' | 'down',
    publisher: {
        enqueue: (input: {
            topic: string
            payload: Record<string, unknown>
        }) => Effect.Effect<void, unknown>
    } | null
) =>
    new HealthTransitionSubscriber.live(
        { changes: Stream.make(snapshot(status)) },
        publisher,
        'svc-health',
        () => new Date('2026-10-27T12:00:00.000Z')
    )

describe('HealthTransitionSubscriber', () => {
    it('publishes one platform.health.down event carrying the failing indicators', async () => {
        const published: { topic: string; payload: Record<string, unknown> }[] =
            []
        const subscriber = subscriberOf('down', {
            enqueue: (input) =>
                Effect.sync(() => {
                    published.push(input)
                }),
        })

        await Effect.runPromise(subscriber.run())

        expect(published).toHaveLength(1)
        expect(published[0]?.topic).toBe('platform.health.down')
        expect(published[0]?.payload).toMatchObject({
            aggregateType: 'platform',
            aggregateId: 'svc-health',
            eventType: 'platform.health.down',
            occurredAt: '2026-10-27T12:00:00.000Z',
            payload: {
                service: 'svc-health',
                status: 'down',
                indicators: [
                    {
                        name: 'database',
                        status: 'down',
                        message: 'connection refused',
                    },
                ],
            },
        })
    })

    it('publishes platform.health.up on recovery', async () => {
        const topics: string[] = []
        const subscriber = subscriberOf('up', {
            enqueue: (input) =>
                Effect.sync(() => {
                    topics.push(input.topic)
                }),
        })

        await Effect.runPromise(subscriber.run())

        expect(topics).toEqual(['platform.health.up'])
    })

    it('keeps reading when a publisher fails', async () => {
        const subscriber = subscriberOf('down', {
            enqueue: () => Effect.fail(new Error('outbox unavailable')),
        })

        await expect(Effect.runPromise(subscriber.run())).resolves.toBe(
            undefined
        )
    })
})
