import { describe, expect, it } from 'vitest'

import {
    METRICS_H05_FEATURE_SCOPES,
    METRICS_H05_PROCEDURE_REGISTRY_ADDITIONS,
    METRICS_H05_REQUIRED_SCOPE_ADDITIONS,
    RUNTIME_METRIC_EMIT_MAX_BYTES,
    RUNTIME_METRIC_EMIT_MAX_POINTS,
    RUNTIME_METRIC_SCRAPE_MAX_LABELS,
    decodeRuntimeMetricCursor,
    encodeRuntimeMetricCursor,
    runtimeMetricEmitInputSchema,
    runtimeMetricEmitResultSchema,
    runtimeMetricScrapeConfigSchema,
    runtimeMetricScrapeConfigSetInputSchema,
    runtimeMetricStreamEventSchema,
    runtimeMetricStreamQuerySchema,
    runtimeMetricsContract,
} from './index'
import {
    domainAppMetricsEmitContract,
    domainAppMetricsScrapeConfigDeleteContract,
    domainAppMetricsScrapeConfigGetContract,
    domainAppMetricsScrapeConfigSetContract,
    domainAppMetricsStreamContract,
} from './domain'

const routeOf = (contract: {
    readonly '~orpc': {
        readonly meta: {
            readonly '~openapi'?: {
                readonly path?: string
                readonly method?: string
            }
        }
    }
}) => contract['~orpc'].meta['~openapi']

const point = {
    name: 'http_requests_total',
    kind: 'counter',
    value: 3,
}

describe('H05 metrics contracts', () => {
    it('validates emit bounds, names, labels, values, kind and timestamps', () => {
        expect(RUNTIME_METRIC_EMIT_MAX_POINTS).toBe(500)
        expect(RUNTIME_METRIC_EMIT_MAX_BYTES).toBe(256 * 1024)
        expect(
            runtimeMetricEmitInputSchema.parse({ points: [point] })
        ).toMatchObject({ points: [point] })
        expect(
            runtimeMetricEmitInputSchema.safeParse({ points: [] }).success
        ).toBe(false)
        expect(
            runtimeMetricEmitInputSchema.safeParse({
                points: Array.from(
                    { length: RUNTIME_METRIC_EMIT_MAX_POINTS + 1 },
                    () => point
                ),
            }).success
        ).toBe(false)
        expect(
            runtimeMetricEmitInputSchema.safeParse({
                points: [{ ...point, name: '1bad name' }],
            }).success
        ).toBe(false)
        expect(
            runtimeMetricEmitInputSchema.safeParse({
                points: [{ ...point, kind: 'histogram' }],
            }).success
        ).toBe(false)
        expect(
            runtimeMetricEmitInputSchema.safeParse({
                points: [{ ...point, value: Number.POSITIVE_INFINITY }],
            }).success
        ).toBe(false)
        expect(
            runtimeMetricEmitInputSchema.safeParse({
                points: [{ ...point, value: 1e16 }],
            }).success
        ).toBe(false)
        expect(
            runtimeMetricEmitInputSchema.safeParse({
                points: [
                    {
                        ...point,
                        labels: Object.fromEntries(
                            Array.from({ length: 33 }, (_, index) => [
                                `k${String(index)}`,
                                'v',
                            ])
                        ),
                    },
                ],
            }).success
        ).toBe(false)
        expect(
            runtimeMetricEmitInputSchema.safeParse({
                points: [{ ...point, at: 'not-a-date' }],
            }).success
        ).toBe(false)
    })

    it('bounds emit result and stream event unions', () => {
        expect(
            runtimeMetricEmitResultSchema.safeParse({
                accepted: 1,
                duplicates: 0,
                receivedAt: '2026-01-01T00:00:00.000Z',
            }).success
        ).toBe(true)
        expect(
            runtimeMetricEmitResultSchema.safeParse({
                accepted: -1,
                duplicates: 0,
                receivedAt: '2026-01-01T00:00:00.000Z',
            }).success
        ).toBe(false)
        expect(runtimeMetricStreamQuerySchema.parse({})).toMatchObject({
            tail: 100,
            follow: true,
            mode: 'raw',
        })
        expect(
            runtimeMetricStreamQuerySchema.safeParse({ tail: 501 }).success
        ).toBe(false)
        expect(
            runtimeMetricStreamQuerySchema.safeParse({
                mode: 'histogram',
                bucketSeconds: 4,
            }).success
        ).toBe(false)
        expect(
            runtimeMetricStreamEventSchema.safeParse({
                type: 'sample',
                sample: {
                    metric: 'm',
                    kind: 'gauge',
                    value: 1,
                    labels: {},
                    at: '2026-01-01T00:00:00.000Z',
                    cursor: encodeRuntimeMetricCursor({
                        at: '2026-01-01T00:00:00.000Z',
                        id: '1',
                    }),
                },
                cursor: 'msm_x',
            }).success
        ).toBe(true)
        expect(
            runtimeMetricStreamEventSchema.safeParse({
                type: 'error',
                code: 'backpressure',
                message: 'slow consumer',
                retryable: true,
            }).success
        ).toBe(true)
        expect(
            runtimeMetricStreamEventSchema.safeParse({
                type: 'end',
                cursor: 'msm_x',
                reason: 'follow_disabled',
                at: '2026-01-01T00:00:00.000Z',
            }).success
        ).toBe(true)
        expect(
            runtimeMetricStreamEventSchema.safeParse({
                type: 'error',
                code: 'unknown',
                message: 'x',
                retryable: false,
            }).success
        ).toBe(false)
    })

    it('validates scrape-config input, masks and provider shapes', () => {
        const valid = {
            enabled: true,
            path: '/metrics',
            port: 9090,
            scheme: 'http',
            intervalSeconds: 15,
            timeoutMs: 5000,
        }
        expect(runtimeMetricScrapeConfigSetInputSchema.parse(valid)).toEqual(
            valid
        )
        for (const patch of [
            { path: 'metrics' },
            { path: '/../metrics' },
            { path: '/metrics?x=1' },
            { path: '/metrics x' },
            { port: 0 },
            { port: 65536 },
            { intervalSeconds: 0 },
            { intervalSeconds: 3601 },
            { timeoutMs: 99 },
            { timeoutMs: 60001 },
            { scheme: 'ftp' },
            {
                labels: Object.fromEntries(
                    Array.from(
                        { length: RUNTIME_METRIC_SCRAPE_MAX_LABELS + 1 },
                        (_, index) => [`k${String(index)}`, 'v']
                    )
                ),
            },
        ]) {
            expect(
                runtimeMetricScrapeConfigSetInputSchema.safeParse({
                    ...valid,
                    ...patch,
                }).success
            ).toBe(false)
        }
        expect(
            runtimeMetricScrapeConfigSetInputSchema.safeParse({
                ...valid,
                authSecretRef: null,
                expectedVersion: 2,
            }).success
        ).toBe(true)
        expect(
            runtimeMetricScrapeConfigSchema.safeParse({
                configured: false,
                enabled: false,
                path: '/metrics',
                port: 0,
                scheme: 'http',
                intervalSeconds: 0,
                timeoutMs: 0,
                labels: {},
                authSecretConfigured: false,
                authSecretRefMasked: null,
                version: 0,
                updatedAt: null,
                source: 'none',
                applied: false,
                provider: {
                    available: false,
                    status: 'unavailable',
                    dependency: 'metrics-scraper',
                    manualPath: 'Operator -> Runtime -> Metrics',
                    reason: 'scrape_provider_unavailable',
                },
            }).success
        ).toBe(true)
    })

    it('declares route paths, procedures metadata and registry additions', () => {
        expect(routeOf(runtimeMetricsContract.emit)).toMatchObject({
            method: 'POST',
            path: '/v1/metrics/emit',
        })
        expect(routeOf(runtimeMetricsContract.stream)).toMatchObject({
            method: 'GET',
            path: '/v1/metrics/stream',
        })
        expect(routeOf(runtimeMetricsContract.scrapeConfig.get)).toMatchObject({
            method: 'GET',
            path: '/v1/metrics/scrape-config',
        })
        expect(routeOf(runtimeMetricsContract.scrapeConfig.set)).toMatchObject({
            method: 'POST',
            path: '/v1/metrics/scrape-config',
        })
        expect(
            routeOf(runtimeMetricsContract.scrapeConfig.delete)
        ).toMatchObject({
            method: 'DELETE',
            path: '/v1/metrics/scrape-config',
        })
        expect(routeOf(domainAppMetricsEmitContract)).toMatchObject({
            method: 'POST',
            path: '/app/v1/runtime/metrics/emit',
        })
        expect(routeOf(domainAppMetricsStreamContract)).toMatchObject({
            method: 'GET',
            path: '/app/v1/runtime/metrics/stream',
        })
        expect(routeOf(domainAppMetricsScrapeConfigGetContract)).toMatchObject({
            method: 'GET',
            path: '/app/v1/runtime/metrics/scrape-config',
        })
        expect(routeOf(domainAppMetricsScrapeConfigSetContract)).toMatchObject({
            method: 'POST',
            path: '/app/v1/runtime/metrics/scrape-config',
        })
        expect(
            routeOf(domainAppMetricsScrapeConfigDeleteContract)
        ).toMatchObject({
            method: 'DELETE',
            path: '/app/v1/runtime/metrics/scrape-config',
        })
        expect(METRICS_H05_REQUIRED_SCOPE_ADDITIONS).toEqual(['metrics.write'])
        expect(METRICS_H05_FEATURE_SCOPES).toEqual({
            metrics: ['metrics.read', 'metrics.write'],
        })
        expect(METRICS_H05_PROCEDURE_REGISTRY_ADDITIONS).toEqual([
            {
                id: 'metrics.emit',
                method: 'POST',
                path: '/v1/metrics/emit',
                action: 'metrics.emit',
                feature: 'metrics',
                scope: 'metrics.write',
                servedBy: 'runtime',
                mutation: true,
            },
            {
                id: 'metrics.stream',
                method: 'GET',
                path: '/v1/metrics/stream',
                action: 'metrics.stream',
                feature: 'metrics',
                scope: 'metrics.read',
                servedBy: 'runtime',
                stream: true,
            },
            {
                id: 'metrics.scrapeConfig.get',
                method: 'GET',
                path: '/v1/metrics/scrape-config',
                action: 'metrics.scrapeConfig.get',
                feature: 'metrics',
                scope: 'metrics.read',
                servedBy: 'runtime',
            },
            {
                id: 'metrics.scrapeConfig.set',
                method: 'POST',
                path: '/v1/metrics/scrape-config',
                action: 'metrics.scrapeConfig.set',
                feature: 'metrics',
                scope: 'metrics.write',
                servedBy: 'runtime',
                mutation: true,
            },
            {
                id: 'metrics.scrapeConfig.delete',
                method: 'DELETE',
                path: '/v1/metrics/scrape-config',
                action: 'metrics.scrapeConfig.delete',
                feature: 'metrics',
                scope: 'metrics.write',
                servedBy: 'runtime',
                mutation: true,
            },
        ])
    })

    it('round-trips opaque metric cursors and rejects malformed ones', () => {
        const cursor = encodeRuntimeMetricCursor({
            at: '2026-01-01T00:00:00.000Z',
            id: '42',
        })
        expect(cursor.startsWith('msm_')).toBe(true)
        expect(decodeRuntimeMetricCursor(cursor)).toEqual({
            at: '2026-01-01T00:00:00.000Z',
            atMs: Date.parse('2026-01-01T00:00:00.000Z'),
            id: '42',
        })
        expect(decodeRuntimeMetricCursor('nope')).toBeNull()
        expect(decodeRuntimeMetricCursor('msm_!!!')).toBeNull()
    })
})
