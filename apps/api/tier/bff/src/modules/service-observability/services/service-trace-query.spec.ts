import { describe, expect, it, vi } from 'vitest'

import {
    MAX_TRACE_REASON_CHARS,
    TRACE_QUERY_ENV,
    TRACE_QUERY_MANUAL_PATH,
    parseServiceTraceSearch,
    runServiceTraceQuery,
    traceQueryUrlOf,
} from './service-trace-query'

const NOW = Date.parse('2026-12-15T12:00:00.000Z')
const TRACE_ID = '0123456789abcdef0123456789abcdef'

const input = {
    serviceId: '11111111-1111-4111-8111-111111111111',
    serviceName: 'api',
    query: { limit: 50 },
}

function fetchOf(
    handler: (url: string) => Response | Promise<Response>
): typeof fetch {
    return ((request: RequestInfo | URL) => {
        const url =
            request instanceof URL
                ? request.toString()
                : typeof request === 'string'
                  ? request
                  : request.url
        return Promise.resolve(handler(url))
    }) as typeof fetch
}

describe('service trace query unconfigured state', () => {
    it('returns typed unconfigured with dependency + manual path when env is absent or blank and never calls fetch', async () => {
        for (const env of [{}, { OBSERVABILITY_TRACE_QUERY_URL: '   ' }]) {
            const fetchSpy = vi.fn()
            const result = await runServiceTraceQuery(input, {
                env,
                fetch: fetchSpy as unknown as typeof fetch,
                now: () => NOW,
            })
            expect(result).toEqual({
                status: 'unconfigured',
                dependency: TRACE_QUERY_ENV,
                manualPath: TRACE_QUERY_MANUAL_PATH,
                generatedAt: new Date(NOW).toISOString(),
            })
            expect(fetchSpy).not.toHaveBeenCalled()
        }
        expect(
            traceQueryUrlOf({
                OBSERVABILITY_TRACE_QUERY_URL: ' http://tempo:3200/ ',
            })
        ).toBe('http://tempo:3200')
    })
})

describe('service trace query configured adapter', () => {
    it('makes a bounded real Tempo search request and parses only real trace summaries', async () => {
        let requested = ''
        const fetchSpy = vi.fn((url: string) => {
            requested = url
            return Promise.resolve(
                new Response(
                    JSON.stringify({
                        traces: [
                            {
                                traceID: TRACE_ID,
                                rootTraceName: 'GET /health',
                                rootTraceNameAlt: null,
                                rootServiceName: 'api',
                                startTimeUnixNano: '1700000000000000000',
                                durationMs: 8,
                                spanSets: [{ spans: [{}, {}] }],
                            },
                            { traceID: 'malformed-no-start' },
                        ],
                    })
                )
            )
        })
        const result = await runServiceTraceQuery(
            {
                ...input,
                query: { operation: 'GET /health', limit: 10 },
            },
            {
                env: { OBSERVABILITY_TRACE_QUERY_URL: 'http://tempo:3200' },
                fetch: fetchOf(fetchSpy),
                now: () => NOW,
            }
        )
        expect(requested).toContain('http://tempo:3200/api/search')
        expect(requested).toContain('limit=10')
        expect(requested).toContain('start=')
        expect(requested).toContain('end=')
        expect(requested).toContain('resource.service.name%3D%22api%22')
        expect(requested).toContain('name%3D%22GET')
        expect(result.status).toBe('ok')
        if (result.status === 'ok') {
            expect(result.traces).toHaveLength(1)
            expect(result.traces[0]).toMatchObject({
                traceId: TRACE_ID,
                rootName: 'GET /health',
                rootServiceName: 'api',
                durationMs: 8,
                spanCount: 2,
            })
            expect(result.truncated).toBe(false)
        }
    })

    it('returns typed unavailable on upstream HTTP failure without fabricating spans', async () => {
        const result = await runServiceTraceQuery(input, {
            env: { OBSERVABILITY_TRACE_QUERY_URL: 'http://tempo:3200' },
            fetch: fetchOf(() => new Response('down', { status: 503 })),
            now: () => NOW,
        })
        expect(result).toEqual({
            status: 'unavailable',
            dependency: TRACE_QUERY_ENV,
            reason: 'Tempo search answered HTTP 503',
            generatedAt: new Date(NOW).toISOString(),
        })
        expect(result).not.toHaveProperty('traces')
    })

    it('returns typed unavailable with bounded reason on network/timeout error and invalid payload', async () => {
        const failing = await runServiceTraceQuery(input, {
            env: { OBSERVABILITY_TRACE_QUERY_URL: 'http://tempo:3200' },
            fetch: fetchOf(() => {
                throw new Error(`timed out ${'x'.repeat(600)}`)
            }),
            now: () => NOW,
        })
        expect(failing.status).toBe('unavailable')
        if (failing.status === 'unavailable') {
            expect(failing.reason.length).toBeLessThanOrEqual(
                MAX_TRACE_REASON_CHARS
            )
            expect(failing.reason).toContain('timed out')
        }

        const invalidJson = await runServiceTraceQuery(input, {
            env: { OBSERVABILITY_TRACE_QUERY_URL: 'http://tempo:3200' },
            fetch: fetchOf(() => new Response('not-json', { status: 200 })),
            now: () => NOW,
        })
        expect(invalidJson.status).toBe('unavailable')

        const badShape = await runServiceTraceQuery(input, {
            env: { OBSERVABILITY_TRACE_QUERY_URL: 'http://tempo:3200' },
            fetch: fetchOf(
                () =>
                    new Response(JSON.stringify({ nope: true }), {
                        status: 200,
                    })
            ),
            now: () => NOW,
        })
        expect(badShape.status).toBe('unavailable')
        expect(parseServiceTraceSearch({ nope: true })).toBeNull()
    })

    it('returns unavailable for a malformed configured URL', async () => {
        const result = await runServiceTraceQuery(input, {
            env: { OBSERVABILITY_TRACE_QUERY_URL: 'not a url' },
            fetch: fetchOf(() => new Response('{}')),
            now: () => NOW,
        })
        expect(result.status).toBe('unavailable')
    })
})
