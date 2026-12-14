import { describe, expect, it } from 'vitest'

import {
    attributesToMap,
    canonicalId,
    chooseStep,
    clampRange,
    coverageOf,
    expectedBucketCount,
    isoOfNano,
    isoOfSeconds,
    parseTempoSearch,
    parseTempoTrace,
    seriesKeyOf,
    spanKindOf,
    spanStatusOf,
    tempoQueryOf,
    traceParentLabel,
} from './observability.model'

const TRACE_ID = '0123456789abcdef0123456789abcdef'
const ROOT_SPAN = '0123456789abcdef'
const CHILD_SPAN = 'fedcba9876543210'

describe('chooseStep', () => {
    it('targets at most 300 points', () => {
        expect(chooseStep(3_600)).toBe(12)
        expect(chooseStep(86_400)).toBe(288)
    })

    it('clamps to the contract bounds', () => {
        expect(chooseStep(60)).toBe(10)
        expect(chooseStep(100_000_000)).toBe(3600)
        expect(chooseStep(0)).toBe(10)
        expect(chooseStep(Number.NaN)).toBe(10)
    })
})

describe('coverageOf', () => {
    it('reports none for an empty answer, never complete', () => {
        expect(coverageOf(0, 60)).toBe('none')
        expect(coverageOf(0, 0)).toBe('none')
    })

    it('is complete at 95 % of the expected buckets', () => {
        expect(coverageOf(60, 60)).toBe('complete')
        expect(coverageOf(95, 100)).toBe('complete')
        expect(coverageOf(5, 0)).toBe('complete')
    })

    it('is partial below the threshold', () => {
        expect(coverageOf(94, 100)).toBe('partial')
        expect(coverageOf(1, 60)).toBe('partial')
    })
})

describe('expectedBucketCount', () => {
    it('counts the buckets that fit in the window', () => {
        expect(expectedBucketCount(0, 60_000, 10)).toBe(6)
        expect(expectedBucketCount(0, 5_000, 10)).toBe(1)
        expect(expectedBucketCount(60_000, 60_000, 10)).toBe(0)
    })
})

describe('seriesKeyOf', () => {
    it('is stable across label order', () => {
        const left = seriesKeyOf({
            source: 'docker',
            serviceId: 'svc',
            metric: 'container.cpu',
            labels: { containerId: 'a', containerName: 'web-1' },
        })
        const right = seriesKeyOf({
            source: 'docker',
            serviceId: 'svc',
            metric: 'container.cpu',
            labels: { containerName: 'web-1', containerId: 'a' },
        })
        expect(left).toBe(right)
        expect(left).toMatch(/^[0-9a-f]{64}$/)
    })

    it('separates services, metrics and labels', () => {
        const base = {
            source: 'docker',
            serviceId: 'svc',
            metric: 'container.cpu',
            labels: { containerId: 'a' },
        } as const
        expect(seriesKeyOf(base)).not.toBe(
            seriesKeyOf({ ...base, serviceId: null })
        )
        expect(seriesKeyOf(base)).not.toBe(
            seriesKeyOf({ ...base, metric: 'container.memory' })
        )
        expect(seriesKeyOf(base)).not.toBe(
            seriesKeyOf({ ...base, labels: { containerId: 'b' } })
        )
    })
})

describe('ids and times', () => {
    it('keeps a hex id and lowercases it', () => {
        expect(canonicalId(TRACE_ID.toUpperCase())).toBe(TRACE_ID)
        expect(canonicalId(ROOT_SPAN)).toBe(ROOT_SPAN)
    })

    it('decodes a base64 span and trace id', () => {
        const spanId = Buffer.from(ROOT_SPAN, 'hex').toString('base64')
        const traceId = Buffer.from(TRACE_ID, 'hex').toString('base64')
        expect(canonicalId(spanId)).toBe(ROOT_SPAN)
        expect(canonicalId(traceId)).toBe(TRACE_ID)
        expect(canonicalId(spanId.replace(/=+$/, ''))).toBe(ROOT_SPAN)
    })

    it('refuses a value that is neither encoding', () => {
        expect(canonicalId('not-an-id!')).toBeNull()
        expect(canonicalId('')).toBeNull()
        expect(canonicalId(42)).toBeNull()
    })

    it('formats epoch seconds and nanoseconds', () => {
        expect(isoOfSeconds(0)).toBe('1970-01-01T00:00:00.000Z')
        expect(isoOfNano('1700000000000000000')).toBe(
            new Date(1_700_000_000_000).toISOString()
        )
        expect(isoOfSeconds(Number.NaN)).toBeNull()
    })

    it('labels a parent id', () => {
        expect(traceParentLabel(null)).toBe('root')
        expect(traceParentLabel(ROOT_SPAN)).toBe('01234567')
    })

    it('clamps a range to the retention start', () => {
        const from = new Date('2026-01-01T00:00:00.000Z')
        const to = new Date('2026-01-02T00:00:00.000Z')
        const cutoff = new Date('2026-01-01T12:00:00.000Z')
        expect(clampRange(from, to, null)).toEqual({
            from,
            to,
            clamped: false,
        })
        expect(clampRange(from, to, cutoff)).toEqual({
            from: cutoff,
            to,
            clamped: true,
        })
    })
})

describe('OTLP vocabulary', () => {
    it('maps the numeric kind enum', () => {
        expect(spanKindOf(0)).toBe('unknown')
        expect(spanKindOf(1)).toBe('internal')
        expect(spanKindOf(2)).toBe('server')
        expect(spanKindOf(3)).toBe('client')
        expect(spanKindOf(4)).toBe('producer')
        expect(spanKindOf(5)).toBe('consumer')
        expect(spanKindOf(99)).toBe('unknown')
        expect(spanKindOf('SPAN_KIND_SERVER')).toBe('server')
    })

    it('maps the status code', () => {
        expect(spanStatusOf({ code: 0 })).toBe('unset')
        expect(spanStatusOf({ code: 1 })).toBe('ok')
        expect(spanStatusOf({ code: 2 })).toBe('error')
        expect(spanStatusOf({ code: 'STATUS_CODE_ERROR' })).toBe('error')
        expect(spanStatusOf({})).toBe('unset')
    })
})

describe('attributesToMap', () => {
    it('renders every OTLP value variant as a string', () => {
        const map = attributesToMap([
            { key: 'http.method', value: { stringValue: 'GET' } },
            { key: 'http.status_code', value: { intValue: 200 } },
            { key: 'ratio', value: { doubleValue: 0.5 } },
            { key: 'cached', value: { boolValue: true } },
            {
                key: 'tags',
                value: { arrayValue: { values: [{ stringValue: 'a' }] } },
            },
            { key: 'empty', value: { stringValue: '' } },
        ])
        expect(map['http.method']).toBe('GET')
        expect(map['http.status_code']).toBe('200')
        expect(map.ratio).toBe('0.5')
        expect(map.cached).toBe('true')
        expect(map.tags).toBe('a')
        expect(map.empty).toBeUndefined()
    })

    it('caps the key count and truncates a value', () => {
        const entries = Array.from({ length: 40 }, (_, index) => ({
            key: `k${String(index)}`,
            value: { stringValue: 'x'.repeat(600) },
        }))
        const map = attributesToMap(entries)
        expect(Object.keys(map)).toHaveLength(32)
        expect(map.k0).toHaveLength(500)
    })
})

describe('parseTempoSearch', () => {
    it('normalizes the store count and matched term', () => {
        const traces = parseTempoSearch(
            {
                traces: [
                    {
                        traceID: TRACE_ID,
                        rootTraceName: 'GET /health',
                        rootServiceName: 'api',
                        startTimeUnixNano: '1700000000000000000',
                        durationMs: 12,
                        spanSets: [{ spans: [{}, {}, {}] }],
                        traceErrors: 2,
                        matchedOn: 'name',
                    },
                ],
            },
            50
        )
        expect(traces).toEqual([
            {
                traceId: TRACE_ID,
                rootName: 'GET /health',
                rootServiceName: 'api',
                startedAt: new Date(1_700_000_000_000).toISOString(),
                durationMs: 12,
                spanCount: 3,
                errorCount: 2,
                matchedOn: 'name',
            },
        ])
    })

    it('bounds the answer at the limit and reports missing counters honestly', () => {
        const traces = parseTempoSearch(
            {
                traces: [
                    {
                        traceId: TRACE_ID,
                        rootName: 'a',
                        startTimeUnixNano: '0',
                    },
                    {
                        traceId: TRACE_ID,
                        rootName: 'b',
                        startTimeUnixNano: '0',
                    },
                ],
            },
            1
        )
        expect(traces).toHaveLength(1)
        expect(traces[0]?.spanCount).toBe(0)
        expect(traces[0]?.errorCount).toBe(0)
        expect(traces[0]?.matchedOn).toBeNull()
    })
})

describe('parseTempoTrace', () => {
    const payload = {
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
                                spanId: ROOT_SPAN,
                                name: 'root',
                                kind: 2,
                                startTimeUnixNano: '1000000',
                                endTimeUnixNano: '3000000',
                                status: { code: 2 },
                                attributes: [
                                    {
                                        key: 'http.method',
                                        value: { stringValue: 'GET' },
                                    },
                                ],
                            },
                            {
                                traceId: TRACE_ID,
                                spanId: CHILD_SPAN,
                                parentSpanId: ROOT_SPAN,
                                name: 'child',
                                kind: 3,
                                startTimeUnixNano: '1500000',
                                endTimeUnixNano: '2000000',
                                status: { code: 1 },
                            },
                        ],
                    },
                ],
            },
        ],
    }

    it('projects spans, services and the trace window', () => {
        const trace = parseTempoTrace(payload, TRACE_ID)
        expect(trace.startedAt).toBe('1970-01-01T00:00:00.001Z')
        expect(trace.durationMs).toBe(2)
        expect(trace.services).toEqual(['api'])
        expect(trace.spans).toHaveLength(2)
        expect(trace.spans[0]).toMatchObject({
            spanId: ROOT_SPAN,
            parentSpanId: null,
            name: 'root',
            serviceName: 'api',
            kind: 'server',
            status: 'error',
            startedAt: '1970-01-01T00:00:00.001Z',
            durationMs: 2,
        })
        expect(trace.spans[0]?.attributes['http.method']).toBe('GET')
        expect(trace.spans[0]?.attributes['service.name']).toBe('api')
        expect(trace.spans[1]).toMatchObject({
            spanId: CHILD_SPAN,
            parentSpanId: ROOT_SPAN,
            kind: 'client',
            status: 'ok',
        })
    })

    it('accepts base64 ids and the resourceSpans spelling', () => {
        const traceId = Buffer.from(TRACE_ID, 'hex').toString('base64')
        const spanId = Buffer.from(ROOT_SPAN, 'hex').toString('base64')
        const trace = parseTempoTrace(
            {
                resourceSpans: [
                    {
                        resource: {
                            attributes: [
                                {
                                    key: 'service.name',
                                    value: { stringValue: 'worker' },
                                },
                            ],
                        },
                        scopeSpans: [
                            {
                                spans: [
                                    {
                                        traceId,
                                        spanId,
                                        name: 'job',
                                        startTimeUnixNano: '0',
                                        endTimeUnixNano: '1000000',
                                    },
                                ],
                            },
                        ],
                    },
                ],
            },
            TRACE_ID
        )
        expect(trace.services).toEqual(['worker'])
        expect(trace.spans[0]?.traceId).toBe(TRACE_ID)
        expect(trace.spans[0]?.spanId).toBe(ROOT_SPAN)
        expect(trace.spans[0]?.kind).toBe('unknown')
        expect(trace.spans[0]?.status).toBe('unset')
    })

    it('reports an unreadable payload as an empty trace', () => {
        expect(parseTempoTrace(null, TRACE_ID)).toEqual({
            startedAt: null,
            durationMs: null,
            services: [],
            spans: [],
        })
        expect(parseTempoTrace({ batches: [{}] }, TRACE_ID).spans).toEqual([])
    })
})

describe('tempoQueryOf', () => {
    it('omits the query when no term is given', () => {
        expect(
            tempoQueryOf({
                service: null,
                operation: null,
                minDurationMs: null,
            })
        ).toBeNull()
    })

    it('builds a TraceQL expression and escapes quotes', () => {
        expect(
            tempoQueryOf({
                service: 'api',
                operation: 'GET "x"',
                minDurationMs: 100,
            })
        ).toBe(
            '{ resource.service.name = "api" && name = "GET \\"x\\"" && duration > 100ms }'
        )
    })
})
