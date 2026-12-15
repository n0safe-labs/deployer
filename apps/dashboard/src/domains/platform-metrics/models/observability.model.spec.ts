import { describe, expect, it } from 'vitest'

import type {
    MetricSeriesPoint,
    MetricStoreStatus,
    TraceSpan,
} from '@deployer/bff-contracts'

import {
    RANGE_PRESETS,
    coverageWords,
    formatDurationMs,
    formatMetricValue,
    rangeOfPreset,
    retentionSourceWords,
    storeStatusWords,
    toSeriesSegments,
    traceLinks,
    traceRows,
} from './observability.model'

function point(
    at: string,
    avg: number,
    overrides: Partial<MetricSeriesPoint> = {}
): MetricSeriesPoint {
    return {
        at,
        avg,
        min: avg,
        max: avg,
        sum: avg,
        samples: 1,
        ...overrides,
    }
}

function span(overrides: Partial<TraceSpan> = {}): TraceSpan {
    return {
        traceId: 'a'.repeat(32),
        spanId: 'b'.repeat(16),
        parentSpanId: null,
        name: 'GET /health',
        serviceName: 'api',
        kind: 'server',
        startedAt: '2026-12-10T10:00:00.000Z',
        durationMs: 100,
        status: 'ok',
        attributes: {},
        ...overrides,
    }
}

function storeStatus(
    overrides: Partial<MetricStoreStatus> = {}
): MetricStoreStatus {
    return {
        running: true,
        lastSuccessAt: '2026-12-10T10:00:00.000Z',
        lastStartedAt: '2026-12-10T09:59:50.000Z',
        lastFinishedAt: '2026-12-10T10:00:00.000Z',
        lastError: null,
        sampledContainers: 3,
        writtenSamples: 12,
        oldestSampleAt: '2026-12-09T10:00:00.000Z',
        newestSampleAt: '2026-12-10T10:00:00.000Z',
        rawRetentionHours: 24,
        rawRetentionSource: 'policy',
        rollupBucketSeconds: 300,
        rollupRetentionDays: 90,
        rollupRetentionSource: 'policy',
        configurationError: null,
        generatedAt: '2026-12-10T10:05:00.000Z',
        ...overrides,
    }
}

describe('the range presets', () => {
    it('offers the four windows with a matching resolution', () => {
        expect(RANGE_PRESETS.map((entry) => entry.value)).toEqual([
            '1h',
            '6h',
            '24h',
            '7d',
        ])
        expect(RANGE_PRESETS.map((entry) => entry.stepSeconds)).toEqual([
            60, 300, 900, 3_600,
        ])
    })

    it('turns a preset into an ISO window ending at the caller’s clock', () => {
        const now = new Date('2026-12-10T12:00:00.000Z')
        expect(rangeOfPreset('1h', now)).toEqual({
            from: '2026-12-10T11:00:00.000Z',
            to: '2026-12-10T12:00:00.000Z',
        })
        expect(rangeOfPreset('7d', now).from).toBe('2026-12-03T12:00:00.000Z')
    })
})

describe('the coverage words', () => {
    it('says an empty window is unknown, never zero', () => {
        expect(coverageWords('none', 0, 60)).toEqual({
            word: 'No stored data',
            tone: 'idle',
            hint: 'No stored data — this is unknown, not zero.',
        })
    })

    it('counts the missing buckets when the window is partial', () => {
        expect(coverageWords('partial', 30, 60)).toMatchObject({
            word: 'Partial',
            tone: 'motion',
            hint: 'Partial — 30 of 60 buckets have no sample.',
        })
    })

    it('confirms a complete window', () => {
        expect(coverageWords('complete', 60, 60).hint).toBe(
            '60 of 60 expected buckets returned a sample.'
        )
    })
})

describe('the sampler words', () => {
    it('states that a sampler which never ran has no backfill', () => {
        expect(
            storeStatusWords(
                storeStatus({ lastSuccessAt: null, lastError: null })
            )
        ).toBe(
            'No stored samples yet — the sampler starts writing on its first tick; there is no backfill.'
        )
    })

    it('reports a failure with zero written samples and the last success age', () => {
        expect(
            storeStatusWords(
                storeStatus({
                    lastError: 'connection refused',
                    writtenSamples: 0,
                })
            )
        ).toBe(
            "The sampler's last tick failed: connection refused. The last success was 5 min ago."
        )
    })

    it('reports a partial tick that still wrote samples', () => {
        expect(
            storeStatusWords(
                storeStatus({
                    lastError: 'container metrics unavailable',
                    writtenSamples: 12,
                })
            )
        ).toBe(
            'The last tick wrote 12 samples, but one source was unavailable: container metrics unavailable. The last success was 5 min ago.'
        )
    })

    it('does not call a stale lease healthy', () => {
        expect(storeStatusWords(storeStatus({ running: false }))).toBe(
            'The sampler is not holding its lease; the last success was 5 min ago, so new samples may be missing.'
        )
    })

    it('reports a live sampler with what its tick wrote', () => {
        expect(storeStatusWords(storeStatus())).toBe(
            'The sampler is running; the last success was 5 min ago and wrote 12 samples.'
        )
    })

    it('names the retention source instead of implying environment only', () => {
        expect(retentionSourceWords('policy')).toBe('stored policy')
        expect(retentionSourceWords('environment')).toBe('environment fallback')
        expect(retentionSourceWords('default')).toBe('default')
    })
})

describe('the series geometry', () => {
    it('keeps a missing bucket as a gap instead of inserting a zero', () => {
        const segments = toSeriesSegments(
            [
                point('2026-12-10T10:00:00.000Z', 1),
                point('2026-12-10T10:01:00.000Z', 2),
                point('2026-12-10T10:02:00.000Z', 3),
                point('2026-12-10T10:10:00.000Z', 4),
                point('2026-12-10T10:11:00.000Z', 5),
            ],
            'avg'
        )
        expect(segments).toEqual([
            {
                times: [
                    '2026-12-10T10:00:00.000Z',
                    '2026-12-10T10:01:00.000Z',
                    '2026-12-10T10:02:00.000Z',
                ],
                values: [1, 2, 3],
            },
            {
                times: ['2026-12-10T10:10:00.000Z', '2026-12-10T10:11:00.000Z'],
                values: [4, 5],
            },
        ])
        expect(segments.flatMap((segment) => segment.values)).not.toContain(0)
    })

    it('takes the requested aggregation out of each point', () => {
        const segments = toSeriesSegments(
            [point('2026-12-10T10:00:00.000Z', 2, { max: 9 })],
            'max'
        )
        expect(segments[0]?.values).toEqual([9])
    })

    it('has no segment for an empty series', () => {
        expect(toSeriesSegments([], 'avg')).toEqual([])
    })
})

describe('the trace waterfall', () => {
    it('nests by parent and scales offsets to the trace total', () => {
        const rows = traceRows([
            span({
                spanId: 'c'.repeat(16),
                parentSpanId: 'b'.repeat(16),
                startedAt: '2026-12-10T10:00:00.020Z',
                durationMs: 50,
            }),
            span({
                spanId: 'b'.repeat(16),
                durationMs: 100,
            }),
            span({
                spanId: 'd'.repeat(16),
                startedAt: '2026-12-10T10:00:00.080Z',
                durationMs: 10,
            }),
        ])

        expect(rows.map((row) => row.spanId)).toEqual([
            'b'.repeat(16),
            'c'.repeat(16),
            'd'.repeat(16),
        ])
        expect(rows.map((row) => row.depth)).toEqual([0, 1, 0])
        expect(rows[0]).toMatchObject({ offsetRatio: 0, widthRatio: 1 })
        expect(rows[1]?.offsetRatio).toBeCloseTo(0.2)
        expect(rows[1]?.widthRatio).toBeCloseTo(0.5)
        expect(rows[2]?.offsetRatio).toBeCloseTo(0.8)
        expect(rows[2]?.widthRatio).toBeCloseTo(0.1)
    })

    it('treats a span whose parent is absent as a root', () => {
        const rows = traceRows([span({ parentSpanId: 'f'.repeat(16) })])
        expect(rows[0]?.depth).toBe(0)
    })

    it('has no rows for an empty trace', () => {
        expect(traceRows([])).toEqual([])
    })
})

describe('the trace links', () => {
    it('builds only the links the attributes name', () => {
        expect(
            traceLinks({
                'deployer.service_id': '11111111-1111-4111-8111-111111111111',
                'deployer.deployment_id':
                    '22222222-2222-4222-8222-222222222222',
                'deployer.request_id': 'req-1',
            })
        ).toEqual({
            serviceHref: '/services/11111111-1111-4111-8111-111111111111/logs',
            deploymentHref:
                '/releases?run=22222222-2222-4222-8222-222222222222',
            requestsHref: '/requests',
        })
    })

    it('accepts the OpenTelemetry request key and the incident key', () => {
        expect(
            traceLinks({
                'http.request_id': 'req-2',
                'deployer.incident_id': 'inc-3',
            })
        ).toEqual({
            requestsHref: '/requests',
            alertsHref: '/settings/alerts?incident=inc-3',
        })
    })

    it('offers nothing when no attribute names a target', () => {
        expect(traceLinks({ 'http.method': 'GET' })).toEqual({})
    })
})

describe('the value formatting', () => {
    it('formats trace durations without inventing precision', () => {
        expect(formatDurationMs(0.4)).toBe('0.4 ms')
        expect(formatDurationMs(12.6)).toBe('13 ms')
        expect(formatDurationMs(1_500)).toBe('1.5 s')
        expect(formatDurationMs(65_000)).toBe('1 min 5 s')
        expect(formatDurationMs(3_900_000)).toBe('1 h 5 min')
    })

    it('formats CPU and memory as shares, network and IO as kilobytes', () => {
        expect(formatMetricValue('cpu.percent', 42.26)).toBe('42.3%')
        expect(formatMetricValue('container.memory.percent', 12)).toBe('12%')
        expect(formatMetricValue('network.rx.bytes', 1_536)).toBe('1536 KB')
        expect(formatMetricValue('blkio.read', 12.6)).toBe('13 KB')
        expect(formatMetricValue('queue.depth', 3.14)).toBe('3.1')
    })
})
