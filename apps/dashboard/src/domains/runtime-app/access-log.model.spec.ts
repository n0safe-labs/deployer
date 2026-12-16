import { describe, expect, it } from 'vitest'

import type { AccessLogResponse } from '@deployer/runtime-app-contracts'

import {
    ACCESS_LOG_WINDOW_OPTIONS,
    accessLogEmptyCopy,
    accessLogSummary,
} from './access-log.model'

const response: AccessLogResponse = {
    serviceId: 'svc_api',
    window: '1h',
    from: '2026-12-15T23:00:00.000Z',
    to: '2026-12-16T00:00:00.000Z',
    generatedAt: '2026-12-16T00:00:00.000Z',
    totalRequests: 40,
    sampleCount: 40,
    truncated: false,
    nextCursor: null,
    statusClasses: { '1xx': 0, '2xx': 38, '3xx': 0, '4xx': 0, '5xx': 2 },
    hostnames: [{ hostname: 'api.example.com', requests: 40 }],
    paths: [{ path: '/health', requests: 40 }],
    latency: {
        count: 40,
        avgMs: 20,
        p50Ms: 18,
        p95Ms: 45,
        maxMs: 90,
        buckets: [],
    },
    events: [],
}

describe('access log model', () => {
    it('computes summary metrics from the response', () => {
        expect(accessLogSummary(response)).toEqual({
            totalRequests: 40,
            errorRatePct: 5,
            p95Ms: 45,
            truncated: false,
        })
        expect(accessLogEmptyCopy(response)).toBe(
            '40 requests in the selected window.'
        )
        expect(
            accessLogEmptyCopy({
                ...response,
                totalRequests: 0,
                truncated: false,
            })
        ).toContain('No requests matched')
        expect(accessLogEmptyCopy({ ...response, truncated: true })).toContain(
            'newest sampled'
        )
    })

    it('offers bounded window options only', () => {
        expect(ACCESS_LOG_WINDOW_OPTIONS.map((option) => option.value)).toEqual(
            ['1h', '6h', '24h', '7d']
        )
    })
})
