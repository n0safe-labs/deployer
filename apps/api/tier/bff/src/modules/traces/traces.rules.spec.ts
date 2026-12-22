import { describe, expect, it } from 'vitest'

import {
    buildTraceDetail,
    buildTraceSearchFilters,
    filterTraceAttributes,
    formatTraceDuration,
    mergeSpanAttributes,
    normalizeTraceId,
    summarizeStoredTrace,
    toTracesSpan,
    traceWaterfallRows,
    truncateTraceError,
    type StoredTraceSpan,
} from './traces.rules'

const TRACE = 'a'.repeat(32)

function span(overrides: Partial<StoredTraceSpan> = {}): StoredTraceSpan {
    return {
        traceId: TRACE,
        spanId: 'b'.repeat(16),
        parentSpanId: null,
        name: 'GET /',
        serviceName: 'api',
        kind: 'server',
        status: 'ok',
        startedAt: new Date('2026-12-16T12:00:00.000Z'),
        endedAt: new Date('2026-12-16T12:00:00.120Z'),
        attributes: { 'http.method': 'GET' },
        resourceAttributes: {
            'service.name': 'api',
            'deployment.environment': 'production',
        },
        ...overrides,
    }
}

describe('BFF traces rules', () => {
    it('derives summaries from spans with root preference and error count', () => {
        const summary = summarizeStoredTrace(TRACE, [
            span({
                spanId: 'c'.repeat(16),
                parentSpanId: 'b'.repeat(16),
                name: 'db query',
                serviceName: 'db',
                status: 'error',
                startedAt: new Date('2026-12-16T12:00:00.020Z'),
                endedAt: new Date('2026-12-16T12:00:00.080Z'),
            }),
            span(),
        ])
        expect(summary).toEqual({
            traceId: TRACE,
            rootName: 'GET /',
            rootServiceName: 'api',
            startedAt: '2026-12-16T12:00:00.000Z',
            durationMs: 120,
            spanCount: 2,
            errorCount: 1,
        })
    })

    it('builds a trace explorer-compatible detail with merged attributes', () => {
        const detail = buildTraceDetail(TRACE, [
            span({
                spanId: 'c'.repeat(16),
                parentSpanId: 'b'.repeat(16),
                name: 'child',
                serviceName: 'db',
            }),
            span(),
        ])
        expect(detail.found).toBe(true)
        expect(detail.services).toEqual(['api', 'db'])
        expect(detail.spans.map((entry) => entry.spanId)).toEqual([
            'b'.repeat(16),
            'c'.repeat(16),
        ])
        expect(detail.spans[0]).toMatchObject({
            traceId: TRACE,
            parentSpanId: null,
            name: 'GET /',
            serviceName: 'api',
            durationMs: 120,
            status: 'ok',
            kind: 'server',
            attributes: {
                'service.name': 'api',
                'deployment.environment': 'production',
                'http.method': 'GET',
            },
        })
        expect(buildTraceDetail(TRACE, [])).toEqual({
            traceId: TRACE,
            found: false,
            startedAt: null,
            durationMs: null,
            services: [],
            spans: [],
        })
    })

    it('computes waterfall rows, offsets and cycle-safe depths', () => {
        const spans = buildTraceDetail(
            TRACE,
            [
                span({
                    spanId: 'c'.repeat(16),
                    parentSpanId: 'b'.repeat(16),
                    startedAt: new Date('2026-12-16T12:00:00.020Z'),
                    endedAt: new Date('2026-12-16T12:00:00.070Z'),
                }),
                span(),
                span({
                    spanId: 'd'.repeat(16),
                    parentSpanId: 'd'.repeat(16),
                    startedAt: new Date('2026-12-16T12:00:00.080Z'),
                    endedAt: new Date('2026-12-16T12:00:00.090Z'),
                }),
            ].map((entry) =>
                entry.spanId === 'b'.repeat(16)
                    ? {
                          ...entry,
                          endedAt: new Date('2026-12-16T12:00:00.100Z'),
                      }
                    : entry
            )
        ).spans
        const rows = traceWaterfallRows(spans)
        expect(rows.map((row) => row.spanId)).toEqual([
            'b'.repeat(16),
            'c'.repeat(16),
            'd'.repeat(16),
        ])
        expect(rows.map((row) => row.depth)).toEqual([0, 1, 0])
        expect(rows[1]?.offsetRatio).toBeCloseTo(0.2)
        expect(rows[1]?.widthRatio).toBeCloseTo(0.5)
        expect(traceWaterfallRows([])).toEqual([])
        expect(toTracesSpan(span()).durationMs).toBe(120)
        expect(mergeSpanAttributes({ a: '1' }, { a: '2', b: '3' })).toEqual({
            a: '2',
            b: '3',
        })
    })

    it('normalizes trace ids and search windows/filters', () => {
        expect(normalizeTraceId(` ${'A'.repeat(32)} `)).toBe('a'.repeat(32))
        expect(normalizeTraceId('bad')).toBeNull()
        const now = new Date('2026-12-16T12:00:00.000Z')
        expect(
            buildTraceSearchFilters(
                {
                    service: 'api',
                    serviceId: 'svc',
                    projectId: 'prj',
                    status: 'error',
                    attributeKey: 'http.method',
                    attributeValue: 'POST',
                    traceId: TRACE.toUpperCase(),
                    from: null,
                    to: null,
                    window: '6h',
                    limit: 9999,
                },
                now
            )
        ).toEqual({
            service: 'api',
            serviceId: 'svc',
            projectId: 'prj',
            status: 'error',
            attributeKey: 'http.method',
            attributeValue: 'POST',
            traceId: TRACE,
            from: new Date('2026-12-16T06:00:00.000Z'),
            to: now,
            limit: 200,
        })
        expect(
            buildTraceSearchFilters(
                {
                    service: null,
                    serviceId: null,
                    projectId: null,
                    status: null,
                    attributeKey: null,
                    attributeValue: null,
                    traceId: null,
                    from: '2026-12-16T10:00:00.000Z',
                    to: '2026-12-16T11:00:00.000Z',
                    window: null,
                    limit: 0,
                },
                now
            )
        ).toMatchObject({
            from: new Date('2026-12-16T10:00:00.000Z'),
            to: new Date('2026-12-16T11:00:00.000Z'),
            limit: 1,
        })
    })

    it('filters attributes and formats durations', () => {
        const attributes = {
            'http.method': 'GET',
            'http.route': '/checkout',
            'service.name': 'api',
        }
        expect(filterTraceAttributes(attributes, { key: 'http' })).toEqual([
            ['http.method', 'GET'],
            ['http.route', '/checkout'],
        ])
        expect(
            filterTraceAttributes(attributes, { key: 'HTTP', value: 'get' })
        ).toEqual([['http.method', 'GET']])
        expect(filterTraceAttributes(attributes)).toEqual([
            ['http.method', 'GET'],
            ['http.route', '/checkout'],
            ['service.name', 'api'],
        ])
        expect(formatTraceDuration(0.4)).toBe('0.4 ms')
        expect(formatTraceDuration(12.6)).toBe('13 ms')
        expect(formatTraceDuration(1_500)).toBe('1.5 s')
        expect(formatTraceDuration(65_000)).toBe('1 min 5 s')
        expect(formatTraceDuration(3_900_000)).toBe('1 h 5 min')
        expect(formatTraceDuration(null)).toBe('—')
        expect(truncateTraceError('x'.repeat(400))).toHaveLength(300)
    })
})
