import { describe, expect, it } from 'vitest'

import type {
    RequestsScreen,
    RequestsSummary,
} from '@deployer/bff-contracts/modules/requests'

import {
    filterSummary,
    formatDuration,
    formatRate,
    rangeLabel,
    requestsSeries,
    sourceNotice,
    sourceSummary,
    STATUS_CLASS_TONE,
} from './model'

const SUMMARY: RequestsSummary = {
    total: 4,
    errors: 1,
    errorRate: 0.25,
    bytes: 2048,
    p50DurationMs: 12,
    p95DurationMs: 90,
    firstAt: '2026-12-08T12:00:00.000Z',
    lastAt: '2026-12-08T12:01:30.000Z',
    statusClasses: [
        { statusClass: '1xx', count: 0, rate: 0 },
        { statusClass: '2xx', count: 3, rate: 0.75 },
        { statusClass: '3xx', count: 0, rate: 0 },
        { statusClass: '4xx', count: 0, rate: 0 },
        { statusClass: '5xx', count: 1, rate: 0.25 },
    ],
    timeline: [
        {
            bucketStart: '2026-12-08T12:00:00.000Z',
            requests: 2,
            errors: 0,
            bytes: 100,
            p95DurationMs: 10,
        },
        {
            bucketStart: '2026-12-08T12:01:00.000Z',
            requests: 2,
            errors: 1,
            bytes: 1948,
            p95DurationMs: 90,
        },
    ],
    topHosts: [{ value: 'api.example.com', count: 4 }],
    topPaths: [{ value: '/v1/items', count: 4 }],
    topRouters: [{ value: 'api@docker', count: 4 }],
}

function screen(overrides: Partial<RequestsScreen> = {}): RequestsScreen {
    return {
        status: 'live',
        range: '1h',
        applied: {
            host: null,
            path: null,
            method: null,
            status: null,
            statusClass: null,
            service: null,
            router: null,
            limit: 100,
        },
        events: [],
        nextCursor: null,
        hasMore: false,
        summary: SUMMARY,
        source: {
            configured: true,
            ingress: 'deployer-traefik',
            platformManaged: false,
            accessLogEnabled: true,
            format: 'json',
            reason: null,
            retentionDays: 7,
            maxRows: 20_000,
            lastEventAt: '2026-12-08T12:01:30.000Z',
        },
        truncated: false,
        notChecked: [],
        denied: [],
        generatedAt: '2026-12-08T12:02:00.000Z',
        ...overrides,
    }
}

describe('requestsSeries', () => {
    it('maps the timeline into aligned x/y arrays', () => {
        expect(requestsSeries(SUMMARY)).toEqual({
            times: ['2026-12-08T12:00:00.000Z', '2026-12-08T12:01:00.000Z'],
            requests: [2, 2],
            errors: [0, 1],
        })
    })

    it('does not draw a chart from an absent or single-point timeline', () => {
        expect(requestsSeries(null)).toBeNull()
        expect(
            requestsSeries({
                ...SUMMARY,
                timeline: SUMMARY.timeline.slice(0, 1),
            })
        ).toBeNull()
    })
})

describe('honest states', () => {
    it('says the ingress is not configured instead of zero requests', () => {
        const notice = sourceNotice(
            screen({
                status: 'not-configured',
                summary: { ...SUMMARY, total: 0 },
                source: {
                    ...screen().source!,
                    configured: false,
                    accessLogEnabled: false,
                    format: null,
                    reason: 'The Traefik ingress is running without access logs.',
                },
            })
        )
        expect(notice?.title).toBe('Access logs are not configured')
        expect(notice?.hint).toContain('without access logs')
    })

    it('says a platform-managed ingress needs a reconcile, not manual flags', () => {
        const notice = sourceNotice(
            screen({
                status: 'not-configured',
                summary: { ...SUMMARY, total: 0 },
                source: {
                    ...screen().source!,
                    platformManaged: true,
                    configured: false,
                    accessLogEnabled: false,
                    format: null,
                    reason: 'The platform-managed Traefik ingress is running an older spec without JSON access logs.',
                },
            })
        )
        expect(notice?.title).toBe('The ingress is running an older spec')
        expect(notice?.hint).toContain('older spec')
        expect(
            sourceSummary({
                ...screen().source!,
                configured: false,
                platformManaged: true,
            })
        ).toContain('Older ingress spec')
    })

    it('distinguishes an unavailable runtime from an empty window', () => {
        const notice = sourceNotice(
            screen({ status: 'unavailable', summary: null, source: null })
        )
        expect(notice?.title).toBe('Requests are unavailable')
        expect(notice?.hint).toContain('not the same as no traffic')
    })

    it('describes an empty configured window', () => {
        const notice = sourceNotice(
            screen({ status: 'empty', summary: { ...SUMMARY, total: 0 } })
        )
        expect(notice?.title).toBe('No requests in this window')
    })

    it('claims no source when the runtime did not report one', () => {
        expect(sourceSummary(null)).toContain('did not report')
        expect(sourceSummary(screen().source)).toContain('20,000 rows')
    })
})

describe('formatting', () => {
    it('formats milliseconds and seconds with an em dash for missing', () => {
        expect(formatDuration(null)).toBe('—')
        expect(formatDuration(12)).toBe('12 ms')
        expect(formatDuration(1500)).toBe('1.5 s')
    })

    it('formats an error rate without inventing precision', () => {
        expect(formatRate(0)).toBe('0%')
        expect(formatRate(0.005)).toBe('0.5%')
        expect(formatRate(0.25)).toBe('25%')
    })

    it('names the window and every active filter', () => {
        expect(rangeLabel('24h')).toBe('24 hours')
        expect(
            filterSummary({
                host: 'api.example.com',
                path: '/v1',
                method: 'GET',
                status: null,
                statusClass: '5xx',
                service: null,
                router: 'api@docker',
                limit: 100,
            })
        ).toBe(
            'host api.example.com · path contains “/v1” · GET · 5xx responses · router api@docker'
        )
    })

    it('keeps status-class tones distinct from each other', () => {
        expect(STATUS_CLASS_TONE['2xx']).toBe('live')
        expect(STATUS_CLASS_TONE['5xx']).toBe('fault')
        expect(STATUS_CLASS_TONE['4xx']).toBe('motion')
    })
})
