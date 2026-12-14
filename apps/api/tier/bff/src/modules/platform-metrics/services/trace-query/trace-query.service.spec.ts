import { Effect, Exit } from 'effect'
import { describe, expect, it } from 'vitest'

import { OBSERVABILITY_ENV_DEFAULTS } from '../../observability/observability.env'

import { TraceQueryService } from './trace-query.service'

const NOW = Date.parse('2026-06-01T12:00:00.000Z')
const TRACE_ID = '0123456789abcdef0123456789abcdef'
const SPAN_ID = '0123456789abcdef'

function envOf(traceQueryUrl: string | null) {
    return {
        traceQueryUrl,
        sampleIntervalMs: OBSERVABILITY_ENV_DEFAULTS.sampleIntervalMs,
        rawRetentionHours: 48,
        rollupBucketSeconds: 300,
        rollupRetentionDays: 30,
        traceTimeoutMs: OBSERVABILITY_ENV_DEFAULTS.traceTimeoutMs,
    }
}

function fetchOf(
    handler: (url: string) => Response | Promise<Response>
): typeof fetch {
    return ((input: RequestInfo | URL) =>
        Promise.resolve(
            handler(
                input instanceof URL
                    ? input.toString()
                    : typeof input === 'string'
                      ? input
                      : input.url
            )
        )) as typeof fetch
}

function service(
    traceQueryUrl: string | null,
    handler: (url: string) => Response | Promise<Response>
) {
    return new TraceQueryService.live({
        env: envOf(traceQueryUrl),
        fetch: fetchOf(handler),
        now: () => NOW,
    })
}

describe('TraceQueryService.status', () => {
    it('reports an unconfigured store without a request', async () => {
        let called = false
        const traces = service(null, () => {
            called = true
            return new Response('{}')
        })
        const status = await Effect.runPromise(traces.status())
        expect(called).toBe(false)
        expect(status).toEqual({
            configured: false,
            store: 'tempo',
            reachable: false,
            error: null,
            checkedAt: new Date(NOW).toISOString(),
        })
    })

    it('reports a 503 as unreachable and keeps the error bounded', async () => {
        const traces = service(
            'http://tempo:3200',
            () => new Response('down', { status: 503 })
        )
        const status = await Effect.runPromise(traces.status())
        expect(status.configured).toBe(true)
        expect(status.reachable).toBe(false)
        expect(status.error).toContain('503')
    })
})

describe('TraceQueryService.search', () => {
    it('parses a valid payload and marks the answer reachable', async () => {
        let requested = ''
        const traces = service('http://tempo:3200', (url) => {
            requested = url
            return new Response(
                JSON.stringify({
                    traces: [
                        {
                            traceID: TRACE_ID,
                            rootTraceName: 'GET /health',
                            rootServiceName: 'api',
                            startTimeUnixNano: '1700000000000000000',
                            durationMs: 8,
                            spanSets: [{ spans: [{}, {}] }],
                        },
                    ],
                })
            )
        })
        const result = await Effect.runPromise(
            traces.search({
                service: 'api',
                operation: null,
                minDurationMs: null,
                from: null,
                to: null,
                limit: 50,
            })
        )
        expect(requested).toContain('/api/search')
        expect(requested).toContain('start=')
        expect(requested).toContain('q=%7B')
        expect(result.status.reachable).toBe(true)
        expect(result.truncated).toBe(false)
        expect(result.traces[0]).toMatchObject({
            traceId: TRACE_ID,
            rootName: 'GET /health',
            spanCount: 2,
            errorCount: 0,
        })
    })

    it('marks a full page as truncated', async () => {
        const traces = service(
            'http://tempo:3200',
            () =>
                new Response(
                    JSON.stringify({
                        traces: [
                            {
                                traceID: TRACE_ID,
                                rootTraceName: 'a',
                                startTimeUnixNano: '0',
                            },
                        ],
                    })
                )
        )
        const result = await Effect.runPromise(
            traces.search({
                service: null,
                operation: null,
                minDurationMs: null,
                from: null,
                to: null,
                limit: 1,
            })
        )
        expect(result.truncated).toBe(true)
    })

    it('answers empty with the store error when the fetch rejects', async () => {
        const traces = service('http://tempo:3200', () => {
            throw new Error('connect ECONNREFUSED')
        })
        const result = await Effect.runPromise(
            traces.search({
                service: null,
                operation: null,
                minDurationMs: null,
                from: null,
                to: null,
                limit: 50,
            })
        )
        expect(result.traces).toEqual([])
        expect(result.status.reachable).toBe(false)
        expect(result.status.error).toContain('ECONNREFUSED')
    })
})

describe('TraceQueryService.get', () => {
    it('refuses a malformed trace id', async () => {
        const traces = service('http://tempo:3200', () => new Response('{}'))
        const exit = await Effect.runPromise(Effect.exit(traces.get('nope')))
        expect(Exit.isFailure(exit)).toBe(true)
    })

    it('projects an OTLP payload', async () => {
        const traces = service(
            'http://tempo:3200',
            () =>
                new Response(
                    JSON.stringify({
                        batches: [
                            {
                                resource: {
                                    attributes: [
                                        {
                                            key: 'service.name',
                                            value: { stringValue: 'api' },
                                        },
                                    ],
                                },
                                scopeSpans: [
                                    {
                                        spans: [
                                            {
                                                traceId: TRACE_ID,
                                                spanId: SPAN_ID,
                                                name: 'GET /health',
                                                kind: 2,
                                                startTimeUnixNano: '1000000',
                                                endTimeUnixNano: '3000000',
                                                status: { code: 1 },
                                            },
                                        ],
                                    },
                                ],
                            },
                        ],
                    })
                )
        )
        const detail = await Effect.runPromise(traces.get(TRACE_ID))
        expect(detail.status.reachable).toBe(true)
        expect(detail.durationMs).toBe(2)
        expect(detail.services).toEqual(['api'])
        expect(detail.spans[0]).toMatchObject({
            spanId: SPAN_ID,
            kind: 'server',
            status: 'ok',
        })
    })
})
