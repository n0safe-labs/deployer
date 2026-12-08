import { describe, expect, it } from 'vitest'

import {
    aggregateRequestEvents,
    buildTimeline,
    percentile,
} from './requests.aggregation'
import {
    statusClassOf,
    type RequestEventRecord,
    type RequestsWindow,
} from './requests.types'

const WINDOW: RequestsWindow = {
    from: new Date('2026-12-08T12:00:00.000Z'),
    to: new Date('2026-12-08T12:02:00.000Z'),
    bucketMs: 60_000,
}

function event(
    overrides: Partial<RequestEventRecord> & {
        occurredAt: Date
    }
): RequestEventRecord {
    const status = overrides.status ?? 200
    return {
        id: overrides.id ?? crypto.randomUUID(),
        occurredAt: overrides.occurredAt,
        method: overrides.method ?? 'GET',
        host: overrides.host ?? 'api.example.com',
        path: overrides.path ?? '/v1/items',
        status,
        statusClass: overrides.statusClass ?? statusClassOf(status),
        durationMs:
            overrides.durationMs === undefined ? 10 : overrides.durationMs,
        bytes: overrides.bytes === undefined ? 100 : overrides.bytes,
        clientAddress: overrides.clientAddress ?? '203.0.113.7',
        userAgent: overrides.userAgent ?? null,
        router:
            overrides.router === undefined ? 'api@docker' : overrides.router,
        service: overrides.service ?? 'api-svc@docker',
        entryPoint: overrides.entryPoint ?? 'public',
        requestId: overrides.requestId ?? null,
        capture: overrides.capture ?? null,
        captured: overrides.captured ?? false,
    }
}

describe('percentile', () => {
    it('uses the nearest rank and returns null for no samples', () => {
        expect(percentile([], 0.5)).toBeNull()
        expect(percentile([10, 20, 30, 40], 0.5)).toBe(20)
        expect(percentile([10, 20, 30, 40], 0.95)).toBe(40)
        expect(percentile([10], 0.95)).toBe(10)
    })
})

describe('aggregateRequestEvents', () => {
    it('counts requests, 5xx errors, bytes and nearest-rank latency', () => {
        const summary = aggregateRequestEvents(
            [
                event({
                    occurredAt: new Date('2026-12-08T12:00:10.000Z'),
                    durationMs: 10,
                }),
                event({
                    occurredAt: new Date('2026-12-08T12:00:20.000Z'),
                    durationMs: 20,
                }),
                event({
                    occurredAt: new Date('2026-12-08T12:01:10.000Z'),
                    durationMs: 30,
                    bytes: 300,
                }),
                event({
                    occurredAt: new Date('2026-12-08T12:01:20.000Z'),
                    durationMs: 40,
                    status: 503,
                    bytes: 400,
                }),
            ],
            WINDOW
        )

        expect(summary.total).toBe(4)
        expect(summary.errors).toBe(1)
        expect(summary.errorRate).toBe(0.25)
        expect(summary.bytes).toBe(900)
        expect(summary.p50DurationMs).toBe(20)
        expect(summary.p95DurationMs).toBe(40)
        expect(summary.statusClasses).toEqual([
            { statusClass: '1xx', count: 0, rate: 0 },
            { statusClass: '2xx', count: 3, rate: 0.75 },
            { statusClass: '3xx', count: 0, rate: 0 },
            { statusClass: '4xx', count: 0, rate: 0 },
            { statusClass: '5xx', count: 1, rate: 0.25 },
        ])
        expect(summary.topHosts).toEqual([
            { value: 'api.example.com', count: 4 },
        ])
    })

    it('buckets the window and fills empty buckets with zero', () => {
        const summary = aggregateRequestEvents(
            [
                event({
                    occurredAt: new Date('2026-12-08T12:00:30.000Z'),
                    durationMs: 10,
                }),
                event({
                    occurredAt: new Date('2026-12-08T12:01:30.000Z'),
                    durationMs: 90,
                    status: 500,
                }),
            ],
            WINDOW
        )

        expect(summary.timeline).toEqual([
            {
                bucketStart: '2026-12-08T12:00:00.000Z',
                requests: 1,
                errors: 0,
                bytes: 100,
                p95DurationMs: 10,
            },
            {
                bucketStart: '2026-12-08T12:01:00.000Z',
                requests: 1,
                errors: 1,
                bytes: 100,
                p95DurationMs: 90,
            },
        ])
        expect(buildTimeline([], WINDOW)).toHaveLength(2)
    })

    it('ignores events outside the window', () => {
        const summary = aggregateRequestEvents(
            [
                event({
                    occurredAt: new Date('2026-12-08T11:59:59.000Z'),
                    durationMs: 999,
                }),
            ],
            WINDOW
        )
        expect(summary.total).toBe(0)
        expect(summary.bytes).toBeNull()
        expect(summary.p50DurationMs).toBeNull()
    })

    it('says bytes are not reported instead of inventing zero', () => {
        const summary = aggregateRequestEvents(
            [
                event({
                    occurredAt: new Date('2026-12-08T12:00:10.000Z'),
                    bytes: null,
                    durationMs: null,
                }),
            ],
            WINDOW
        )
        expect(summary.bytes).toBeNull()
        expect(summary.p50DurationMs).toBeNull()
        expect(summary.p95DurationMs).toBeNull()
        expect(summary.total).toBe(1)
    })

    it('sorts top lists by count and then name', () => {
        const summary = aggregateRequestEvents(
            [
                event({
                    occurredAt: new Date('2026-12-08T12:00:10.000Z'),
                    host: 'b.example.com',
                    path: '/b',
                }),
                event({
                    occurredAt: new Date('2026-12-08T12:00:20.000Z'),
                    host: 'a.example.com',
                    path: '/a',
                }),
                event({
                    occurredAt: new Date('2026-12-08T12:00:30.000Z'),
                    host: 'a.example.com',
                    path: '/a',
                    router: null,
                }),
            ],
            WINDOW
        )
        expect(summary.topHosts).toEqual([
            { value: 'a.example.com', count: 2 },
            { value: 'b.example.com', count: 1 },
        ])
        expect(summary.topPaths).toEqual([
            { value: '/a', count: 2 },
            { value: '/b', count: 1 },
        ])
        expect(summary.topRouters).toEqual([{ value: 'api@docker', count: 2 }])
    })
})
