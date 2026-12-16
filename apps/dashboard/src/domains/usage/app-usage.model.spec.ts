import { describe, expect, it } from 'vitest'

import {
    runtimeAppUsageBucketSeconds,
    runtimeAppUsageQuotaDefaults,
    type RuntimeAppUsageScreen,
} from '@deployer/bff-contracts'

import {
    appUsageFigures,
    appUsageHasData,
    quotaView,
    usageWindowLabel,
} from './app-usage.model'

const emptyScreen = (): RuntimeAppUsageScreen => ({
    range: '24h',
    bucketSeconds: runtimeAppUsageBucketSeconds,
    series: [],
    totals: null,
    sampleCount: 0,
    quota: {
        source: runtimeAppUsageQuotaDefaults.source,
        requestWindowMs: runtimeAppUsageQuotaDefaults.requestWindowMs,
        requestMax: runtimeAppUsageQuotaDefaults.requestMax,
        mutationWindowMs: runtimeAppUsageQuotaDefaults.mutationWindowMs,
        mutationMax: runtimeAppUsageQuotaDefaults.mutationMax,
        maxConcurrency: runtimeAppUsageQuotaDefaults.maxConcurrency,
        maxStreams: runtimeAppUsageQuotaDefaults.maxStreams,
        used: { requests: null, mutations: null },
        remaining: { requests: null, mutations: null },
    },
    generatedAt: '2026-12-15T12:00:00.000Z',
})

const measuredScreen = (
    overrides: Partial<RuntimeAppUsageScreen> = {}
): RuntimeAppUsageScreen => ({
    ...emptyScreen(),
    sampleCount: 1,
    totals: {
        requests: 12,
        mutations: 3,
        streamOpens: 1,
        rateLimitRefusals: 2,
        bytesIn: 100,
        bytesOut: 200,
        sampleCount: 1,
    },
    quota: {
        ...emptyScreen().quota,
        used: { requests: 12, mutations: 3 },
        remaining: { requests: 108, mutations: 27 },
    },
    ...overrides,
})

describe('app usage figures', () => {
    it('never fabricates zero for a sample-less screen', () => {
        const screen = emptyScreen()

        expect(appUsageHasData(screen)).toBe(false)
        expect(appUsageFigures(screen)).toEqual({
            requests: null,
            mutations: null,
            streamOpens: null,
            rateLimitRefusals: null,
            bytesIn: null,
            bytesOut: null,
        })
    })

    it('shows measured zeros as real zeros', () => {
        const screen = measuredScreen({
            totals: {
                requests: 0,
                mutations: 0,
                streamOpens: 0,
                rateLimitRefusals: 0,
                bytesIn: 0,
                bytesOut: 0,
                sampleCount: 1,
            },
        })

        expect(appUsageHasData(screen)).toBe(true)
        expect(appUsageFigures(screen)).toEqual({
            requests: 0,
            mutations: 0,
            streamOpens: 0,
            rateLimitRefusals: 0,
            bytesIn: 0,
            bytesOut: 0,
        })
    })

    it('keeps figures null when sampleCount is zero even if totals exist', () => {
        const screen = measuredScreen({ sampleCount: 0 })

        expect(appUsageFigures(screen).requests).toBeNull()
    })
})

describe('quotaView', () => {
    it('reports measured remaining counts and exhaustion', () => {
        const view = quotaView(measuredScreen())

        expect(view).toEqual({
            source: 'runtime_defaults',
            requestLimit: 120,
            mutationLimit: 30,
            requestUsed: 12,
            mutationUsed: 3,
            requestRemaining: 108,
            mutationRemaining: 27,
            exhausted: false,
        })
    })

    it('treats a measured remaining zero as exhausted', () => {
        const screen = measuredScreen({
            quota: {
                ...measuredScreen().quota,
                remaining: { requests: 0, mutations: 27 },
            },
        })

        expect(quotaView(screen).exhausted).toBe(true)
    })

    it('does not call unknown remaining counts exhausted', () => {
        const view = quotaView(emptyScreen())

        expect(view.requestUsed).toBeNull()
        expect(view.mutationUsed).toBeNull()
        expect(view.requestRemaining).toBeNull()
        expect(view.mutationRemaining).toBeNull()
        expect(view.exhausted).toBe(false)
    })
})

describe('usageWindowLabel', () => {
    it('labels every range', () => {
        expect(usageWindowLabel('1h')).toBe('Last hour')
        expect(usageWindowLabel('24h')).toBe('Last 24 hours')
        expect(usageWindowLabel('7d')).toBe('Last 7 days')
        expect(usageWindowLabel('30d')).toBe('Last 30 days')
    })
})
