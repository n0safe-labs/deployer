import { describe, expect, it } from 'vitest'

import type {
    ServiceObservabilityMetricsHistory,
    ServiceObservabilityTraceResult,
} from '@deployer/bff-contracts'

import { metricHistoryStatusWords, traceResultView } from './model'

const history = (
    overrides: Partial<ServiceObservabilityMetricsHistory> = {}
): ServiceObservabilityMetricsHistory => ({
    serviceId: 'svc-1',
    metric: 'cpu.percent',
    environment: null,
    source: 'rollup',
    status: 'available',
    buckets: [
        {
            at: '2026-12-15T12:00:00.000Z',
            min: 1,
            max: 3,
            avg: 2,
            sum: 6,
            samples: 3,
        },
    ],
    from: '2026-12-15T11:00:00.000Z',
    to: '2026-12-15T12:00:00.000Z',
    retentionFrom: '2026-11-15T12:00:00.000Z',
    notChecked: [],
    denied: [],
    generatedAt: '2026-12-15T12:00:00.000Z',
    ...overrides,
})

describe('metric history status wording', () => {
    it('reports rollup/raw buckets truthfully when data exists', () => {
        expect(metricHistoryStatusWords(history()).word).toBe('Rollup buckets')
        expect(metricHistoryStatusWords(history({ source: 'raw' })).word).toBe(
            'Raw samples'
        )
        expect(metricHistoryStatusWords(history()).tone).toBe('live')
    })

    it('keeps empty range as no data, never zero', () => {
        const words = metricHistoryStatusWords(
            history({ status: 'no_data', source: 'none', buckets: [] })
        )
        expect(words.word).toBe('No data')
        expect(words.detail).toContain('synthesized zeros')
        expect(words.tone).toBe('idle')
    })

    it('reports not_checked separately from no data', () => {
        const words = metricHistoryStatusWords(
            history({ status: 'not_checked', source: 'none', buckets: [] })
        )
        expect(words.word).toBe('Not checked')
        expect(words.tone).toBe('fault')
    })
})

describe('trace result wording', () => {
    it('names the unconfigured dependency and manual path', () => {
        const result: ServiceObservabilityTraceResult = {
            status: 'unconfigured',
            dependency: 'OBSERVABILITY_TRACE_QUERY_URL',
            manualPath: 'Set OBSERVABILITY_TRACE_QUERY_URL',
            generatedAt: '2026-12-15T12:00:00.000Z',
        }
        const view = traceResultView(result)
        expect(view.word).toBe('Not configured')
        expect(view.detail).toContain('OBSERVABILITY_TRACE_QUERY_URL')
        expect(view.manualPath).toBe('Set OBSERVABILITY_TRACE_QUERY_URL')
        expect(view.rows).toEqual([])
    })

    it('surfaces an unavailable upstream reason without fabricating rows', () => {
        const view = traceResultView({
            status: 'unavailable',
            dependency: 'OBSERVABILITY_TRACE_QUERY_URL',
            reason: 'HTTP 503',
            generatedAt: '2026-12-15T12:00:00.000Z',
        })
        expect(view.word).toBe('Unavailable')
        expect(view.reason).toBe('HTTP 503')
        expect(view.detail).toContain('not an empty trace list')
        expect(view.rows).toEqual([])
    })

    it('renders parsed traces only for an ok result', () => {
        const view = traceResultView({
            status: 'ok',
            dependency: 'OBSERVABILITY_TRACE_QUERY_URL',
            traces: [
                {
                    traceId: 'abc',
                    rootName: 'GET /health',
                    rootServiceName: 'api',
                    startedAt: '2026-12-15T12:00:00.000Z',
                    durationMs: 8,
                    spanCount: 2,
                    errorCount: 0,
                },
            ],
            truncated: true,
            generatedAt: '2026-12-15T12:00:00.000Z',
        })
        expect(view.word).toBe('Traces')
        expect(view.rows).toHaveLength(1)
        expect(view.detail).toContain('truncated')
    })
})
