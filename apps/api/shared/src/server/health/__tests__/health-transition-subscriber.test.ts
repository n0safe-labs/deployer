import { Effect, Logger, Stream } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    HealthTransitionSubscriber,
    formatHealthTransition,
    sanitizeHealthMessage,
    sanitizeIndicatorDetail,
} from '../health-transition-subscriber'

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

const memoryDownSnapshot = (): HealthSnapshot => ({
    status: 'down',
    info: {},
    error: {},
    details: {},
    indicators: [
        {
            name: 'memory',
            status: 'down',
            latencyMs: 2,
            message:
                'container/RSS ratio is at 96% (threshold 95%) for 3 consecutive samples — heap ratio 60% — out of memory imminent',
            detail: {
                threshold: 0.95,
                heapRatio: 0.6,
                consecutiveOverThreshold: 3,
                heapUsedMb: 60,
                heapTotalMb: 100,
                rssMb: 96,
                containerLimitMb: 100,
                containerRatio: 0.96,
                // Sensitive/oversized extras must never be logged or published.
                password: 'hunter2-secret',
                url: 'redis://:super-secret@redis:6379',
                huge: 'x'.repeat(10_000),
            },
        },
    ],
    checkedAt: '2026-10-27T12:00:00.000Z',
    durationMs: 3,
})

function captureLogs() {
    const entries: { level: string; message: string }[] = []
    const layer = Logger.layer([
        Logger.make(({ message, logLevel }) => {
            entries.push({ level: logLevel, message: String(message) })
        }),
    ])
    return { layer, entries }
}

const subscriberOf = (
    status: 'up' | 'down',
    publisher: {
        enqueue: (input: {
            topic: string
            payload: Record<string, unknown>
        }) => Effect.Effect<void, unknown>
    } | null,
    snapshotValue: HealthSnapshot = snapshot(status)
) =>
    new HealthTransitionSubscriber.live(
        { changes: Stream.make(snapshotValue) },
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
            aggregateType: 'service',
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

    it('publishes platform.health.up on recovery and keeps the up log line recognizable', async () => {
        const topics: string[] = []
        const logs = captureLogs()
        const subscriber = subscriberOf('up', {
            enqueue: (input) =>
                Effect.sync(() => {
                    topics.push(input.topic)
                }),
        })

        await Effect.runPromise(subscriber.run().pipe(Effect.provide(logs.layer)))

        expect(topics).toEqual(['platform.health.up'])
        expect(logs.entries).toEqual([
            {
                level: 'Info',
                message: 'svc-health platform.health.up (all indicators up)',
            },
        ])
    })

    it('includes bounded indicator message and key metrics in the log and event', async () => {
        const published: { topic: string; payload: Record<string, unknown> }[] =
            []
        const logs = captureLogs()
        const subscriber = subscriberOf(
            'down',
            {
                enqueue: (input) =>
                    Effect.sync(() => {
                        published.push(input)
                    }),
            },
            memoryDownSnapshot()
        )

        await Effect.runPromise(subscriber.run().pipe(Effect.provide(logs.layer)))

        expect(logs.entries).toHaveLength(1)
        const line = logs.entries[0]?.message ?? ''
        expect(logs.entries[0]?.level).toBe('Warn')
        expect(line).toContain('svc-health platform.health.down (memory)')
        expect(line).toContain('container/RSS ratio is at 96%')
        expect(line).toContain('heapRatio=0.6')
        expect(line).toContain('threshold=0.95')
        expect(line).toContain('consecutiveOverThreshold=3')
        expect(line).toContain('containerRatio=0.96')
        expect(line).not.toContain('\n')
        expect(line).not.toContain('hunter2')
        expect(line).not.toContain('super-secret')
        expect(line).not.toContain('xxxx')
        expect(line.length).toBeLessThan(600)

        expect(published).toHaveLength(1)
        expect(published[0]?.topic).toBe('platform.health.down')
        const envelope = published[0]?.payload as {
            payload: {
                indicators: {
                    name: string
                    status: string
                    message?: string
                    detail?: Record<string, unknown>
                }[]
            }
        }
        const sent = envelope.payload.indicators[0]
        expect(sent?.name).toBe('memory')
        expect(sent?.status).toBe('down')
        expect(sent?.message).toContain('container/RSS ratio is at 96%')
        expect(sent?.detail).toEqual({
            threshold: 0.95,
            heapRatio: 0.6,
            consecutiveOverThreshold: 3,
            heapUsedMb: 60,
            heapTotalMb: 100,
            rssMb: 96,
            containerLimitMb: 100,
            containerRatio: 0.96,
        })
        expect(sent?.detail).not.toHaveProperty('password')
        expect(sent?.detail).not.toHaveProperty('url')
        expect(sent?.detail).not.toHaveProperty('huge')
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

describe('health transition formatting helpers', () => {
    it('renders the recognizable up format and bounded down diagnostics', () => {
        expect(
            formatHealthTransition({
                serviceName: 'svc-health',
                eventType: 'platform.health.up',
                indicators: [{ name: 'database', status: 'up' }],
            })
        ).toBe('svc-health platform.health.up (all indicators up)')

        const line = formatHealthTransition({
            serviceName: 'svc-health',
            eventType: 'platform.health.down',
            indicators: [
                {
                    name: 'memory',
                    status: 'down',
                    message: 'container/RSS ratio is at 96%',
                    detail: { threshold: 0.95, heapRatio: 0.6 },
                },
            ],
        })
        expect(line).toBe(
            'svc-health platform.health.down (memory) — memory: container/RSS ratio is at 96% [threshold=0.95, heapRatio=0.6]'
        )
    })

    it('bounds and redacts messages to one safe line', () => {
        expect(
            sanitizeHealthMessage(
                'redis://:s3cret@host:6379 refused password=hunter2\nretrying'
            )
        ).toBe('redis://***@host:6379 refused password=*** retrying')

        const bounded = sanitizeHealthMessage(`boom\n${'x'.repeat(1_000)}`)
        expect(bounded).not.toContain('\n')
        expect(bounded.length).toBeLessThanOrEqual(240)
        expect(bounded.endsWith('…')).toBe(true)
    })

    it('keeps only whitelisted bounded primitives in detail', () => {
        expect(
            sanitizeIndicatorDetail({
                threshold: 0.95,
                heapRatio: 0.6,
                rssMb: 96,
                applied: 3,
                version: 'PostgreSQL 16.4',
                url: 'redis://:secret@host',
                password: 'hunter2',
                nested: { secret: 'x' },
                invalid: Number.NaN,
                huge: 'x'.repeat(500),
            })
        ).toEqual({
            threshold: 0.95,
            heapRatio: 0.6,
            rssMb: 96,
            applied: 3,
            version: 'PostgreSQL 16.4',
        })
    })
})
