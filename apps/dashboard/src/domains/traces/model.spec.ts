import { describe, expect, it } from 'vitest'

import type {
    TracesDetail,
    TracesSearchResult,
    TracesSpan,
    TracesStoreStatus,
} from '@deployer/bff-contracts/modules/traces/traces'

import { traceLinks } from '@/domains/platform-metrics/models/observability.model'
import { Services } from '@/routes'

import {
    defaultTraceSearchQuery,
    filterTraceAttributes,
    formatTraceDuration,
    hasTraceLinks,
    mergedSpanAttributes,
    spanKindLabel,
    spanStatusView,
    traceAttributeLinks,
    traceDetailState,
    traceListState,
    traceServiceSearchHref,
    traceStoreState,
    traceStoreView,
    traceWaterfallRows,
} from './model'

const TRACE = 'a'.repeat(32)
const SPAN = 'b'.repeat(16)
const NOW = '2026-12-16T12:00:00.000Z'

function status(available = true): TracesStoreStatus {
    return {
        store: 'persisted_otlp',
        available,
        error: available ? null : 'The store is unavailable.',
        checkedAt: NOW,
    }
}

function span(overrides: Partial<TracesSpan> = {}): TracesSpan {
    return {
        traceId: TRACE,
        spanId: SPAN,
        parentSpanId: null,
        name: 'GET /checkout',
        serviceName: 'api',
        kind: 'server',
        startedAt: '2026-12-16T11:59:00.000Z',
        durationMs: 100,
        status: 'ok',
        attributes: { 'http.method': 'GET' },
        ...overrides,
    }
}

function detail(overrides: Partial<TracesDetail> = {}): TracesDetail {
    return {
        status: status(),
        traceId: TRACE,
        found: true,
        startedAt: '2026-12-16T11:59:00.000Z',
        durationMs: 100,
        services: ['api'],
        spans: [span()],
        ...overrides,
    }
}

describe('trace store and list honest states', () => {
    it('keeps store status distinct from empty data', () => {
        expect(traceStoreState(null)).toBe('unknown')
        expect(traceStoreState(status(true))).toBe('available')
        expect(traceStoreState(status(false))).toBe('unavailable')
        expect(traceStoreView(status(true))).toMatchObject({
            word: 'Persisted OTLP store available',
            tone: 'live',
        })
        expect(traceStoreView(status(false))).toMatchObject({
            word: 'Persisted OTLP store unavailable',
            tone: 'fault',
        })
        expect(traceStoreView(null)).toMatchObject({
            word: 'Trace store status not checked',
            tone: 'idle',
        })
    })

    it('shows store_unavailable before empty or failed states', () => {
        expect(
            traceListState({
                status: status(false),
                failed: true,
            })
        ).toMatchObject({ kind: 'store_unavailable' })
        const result: TracesSearchResult = {
            status: status(true),
            traces: [],
            truncated: false,
        }
        expect(traceListState({ result })).toMatchObject({
            kind: 'empty',
            truncated: false,
        })
        expect(traceListState({ result: null })).toEqual({ kind: 'loading' })
        expect(traceListState({ failed: true })).toMatchObject({
            kind: 'error',
        })
    })

    it('lists summaries and reports truncated search results', () => {
        const state = traceListState({
            result: {
                status: status(true),
                traces: [
                    {
                        traceId: TRACE,
                        rootName: 'GET /checkout',
                        rootServiceName: 'api',
                        startedAt: '2026-12-16T11:59:00.000Z',
                        durationMs: 100,
                        spanCount: 2,
                        errorCount: 1,
                    },
                ],
                truncated: true,
            },
        })
        expect(state).toMatchObject({ kind: 'ready', truncated: true })
        if (state.kind === 'ready') {
            expect(state.traces[0]?.traceId).toBe(TRACE)
        }
    })

    it('distinguishes unavailable, missing and ready trace detail', () => {
        expect(traceDetailState({ detail: null })).toEqual({ kind: 'loading' })
        expect(
            traceDetailState({
                detail: detail({ status: status(false) }),
            })
        ).toMatchObject({ kind: 'store_unavailable' })
        expect(
            traceDetailState({
                detail: detail({ found: false, spans: [] }),
            })
        ).toMatchObject({ kind: 'not_found' })
        expect(traceDetailState({ failed: true })).toMatchObject({
            kind: 'error',
        })
        expect(traceDetailState({ detail: detail() })).toMatchObject({
            kind: 'ready',
        })
    })
})

describe('trace waterfall and attributes', () => {
    it('builds waterfall rows, offsets, widths and cycle-safe depth', () => {
        const spans = [
            span({
                spanId: 'c'.repeat(16),
                parentSpanId: SPAN,
                startedAt: '2026-12-16T11:59:00.020Z',
                durationMs: 50,
            }),
            span(),
            span({
                spanId: 'd'.repeat(16),
                parentSpanId: 'd'.repeat(16),
                startedAt: '2026-12-16T11:59:00.080Z',
                durationMs: 10,
            }),
        ]
        const rows = traceWaterfallRows(spans)
        expect(rows.map((row) => row.spanId)).toEqual([
            SPAN,
            'c'.repeat(16),
            'd'.repeat(16),
        ])
        expect(rows.map((row) => row.depth)).toEqual([0, 1, 0])
        expect(rows[1]?.offsetRatio).toBeCloseTo(0.2)
        expect(rows[1]?.widthRatio).toBeCloseTo(0.5)
        expect(traceWaterfallRows([])).toEqual([])
        expect(spanStatusView('ok')).toEqual({ word: 'Ok', tone: 'live' })
        expect(spanStatusView('error')).toEqual({
            word: 'Error',
            tone: 'fault',
        })
        expect(spanStatusView('unset')).toEqual({
            word: 'Unset',
            tone: 'idle',
        })
        expect(spanKindLabel('server')).toBe('Server')
    })

    it('filters attributes case-insensitively and formats durations', () => {
        const attributes = {
            'http.route': '/checkout',
            'http.method': 'GET',
            'service.name': 'api',
        }
        expect(filterTraceAttributes(attributes, { key: 'HTTP' })).toEqual([
            { key: 'http.method', value: 'GET' },
            { key: 'http.route', value: '/checkout' },
        ])
        expect(
            filterTraceAttributes(attributes, { key: 'http', value: 'get' })
        ).toEqual([{ key: 'http.method', value: 'GET' }])
        expect(filterTraceAttributes(attributes)).toEqual([
            { key: 'http.method', value: 'GET' },
            { key: 'http.route', value: '/checkout' },
            { key: 'service.name', value: 'api' },
        ])
        expect(formatTraceDuration(0.4)).toBe('0.4 ms')
        expect(formatTraceDuration(12.6)).toBe('13 ms')
        expect(formatTraceDuration(1_500)).toBe('1.5 s')
        expect(formatTraceDuration(65_000)).toBe('1 min 5 s')
        expect(formatTraceDuration(3_900_000)).toBe('1 h 5 min')
        expect(formatTraceDuration(null)).toBe('—')
        expect(defaultTraceSearchQuery).toMatchObject({
            service: null,
            limit: 50,
            window: '1h',
        })
    })
})

describe('trace links', () => {
    it('builds a services search link from a service name', () => {
        const href = traceServiceSearchHref('checkout api')
        expect(href).toBe(Services({}, { q: 'checkout api' }))
        expect(href).toContain('/services?')
        expect(href).toContain('q=checkout')
    })

    it('maps deployer and http attributes to links only when present', () => {
        const attributes = {
            'deployer.service_id': 'svc-1',
            'deployer.deployment_id': 'dep-1',
            'http.request_id': 'req-1',
            'deployer.incident_id': 'inc-1',
        }
        const links = traceAttributeLinks(attributes)
        expect(links).toEqual(traceLinks(attributes))
        expect(links.serviceHref).toBeDefined()
        expect(links.deploymentHref).toBeDefined()
        expect(links.requestsHref).toBeDefined()
        expect(links.alertsHref).toBeDefined()
        expect(hasTraceLinks(links)).toBe(true)

        const none = traceAttributeLinks({ 'http.method': 'GET' })
        expect(none).toEqual({})
        expect(hasTraceLinks(none)).toBe(false)
        expect(
            hasTraceLinks(
                traceAttributeLinks({ 'deployer.request_id': 'req-2' })
            )
        ).toBe(true)
    })

    it('merges span attributes with later spans winning', () => {
        expect(
            mergedSpanAttributes([
                span({ attributes: { 'deployer.service_id': 'svc-1' } }),
                span({ attributes: { 'deployer.deployment_id': 'dep-1' } }),
            ])
        ).toEqual({
            'deployer.service_id': 'svc-1',
            'deployer.deployment_id': 'dep-1',
        })
    })
})
