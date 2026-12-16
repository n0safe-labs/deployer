import { describe, expect, it } from 'vitest'

import {
    runtimeAppUsageBucketSeconds,
    runtimeAppUsageQuotaDefaults,
} from '@deployer/bff-contracts/modules/runtime-app'

import {
    aggregateAppUsage,
    filterUsageRowsForOrganization,
    usageRangeStart,
    type RuntimeAppUsageRow,
} from './runtime-app-usage.model'

const ORG = '00000000-0000-4000-8000-000000000001'
const NOW = new Date('2026-12-15T12:00:00.000Z')

const row = (
    overrides: Partial<RuntimeAppUsageRow> = {}
): RuntimeAppUsageRow => ({
    organizationId: ORG,
    bucketStart: new Date('2026-12-15T11:59:00.000Z'),
    requests: 0,
    mutations: 0,
    streamOpens: 0,
    rateLimitRefusals: 0,
    bytesIn: 0,
    bytesOut: 0,
    serviceId: '11111111-1111-4111-8111-111111111111',
    projectId: null,
    ...overrides,
})

describe('usageRangeStart', () => {
    it('subtracts each range window from now', () => {
        expect(usageRangeStart('1h', NOW).toISOString()).toBe(
            '2026-12-15T11:00:00.000Z'
        )
        expect(usageRangeStart('24h', NOW).toISOString()).toBe(
            '2026-12-14T12:00:00.000Z'
        )
        expect(usageRangeStart('7d', NOW).toISOString()).toBe(
            '2026-12-08T12:00:00.000Z'
        )
        expect(usageRangeStart('30d', NOW).toISOString()).toBe(
            '2026-11-15T12:00:00.000Z'
        )
    })
})

describe('filterUsageRowsForOrganization', () => {
    it('drops rows from another tenant', () => {
        const rows = [
            row({ requests: 3 }),
            row({ organizationId: 'foreign-org', requests: 99 }),
        ]
        const owned = filterUsageRowsForOrganization(rows, ORG)
        expect(owned).toHaveLength(1)
        expect(owned[0]?.requests).toBe(3)
    })
})

describe('aggregateAppUsage', () => {
    it('sums rows by bucket start, sorts ascending and counts samples', () => {
        const rows = [
            row({
                bucketStart: new Date('2026-12-15T11:59:00.000Z'),
                requests: 5,
                mutations: 2,
                streamOpens: 1,
                rateLimitRefusals: 0,
                bytesIn: 100,
                bytesOut: 200,
            }),
            row({
                bucketStart: new Date('2026-12-15T11:58:00.000Z'),
                requests: 4,
                mutations: 1,
                streamOpens: 0,
                rateLimitRefusals: 3,
                bytesIn: 10,
                bytesOut: 20,
            }),
            row({
                bucketStart: new Date('2026-12-15T11:59:00.000Z'),
                requests: 7,
                mutations: 3,
                streamOpens: 2,
                rateLimitRefusals: 1,
                bytesIn: 1000,
                bytesOut: 2000,
            }),
        ]

        const screen = aggregateAppUsage({ rows, range: '24h', now: NOW })

        expect(screen.range).toBe('24h')
        expect(screen.bucketSeconds).toBe(runtimeAppUsageBucketSeconds)
        expect(screen.generatedAt).toBe(NOW.toISOString())
        expect(screen.series).toEqual([
            {
                bucketStart: '2026-12-15T11:58:00.000Z',
                requests: 4,
                mutations: 1,
                streamOpens: 0,
                rateLimitRefusals: 3,
                bytesIn: 10,
                bytesOut: 20,
                sampleCount: 1,
            },
            {
                bucketStart: '2026-12-15T11:59:00.000Z',
                requests: 12,
                mutations: 5,
                streamOpens: 3,
                rateLimitRefusals: 1,
                bytesIn: 1100,
                bytesOut: 2200,
                sampleCount: 2,
            },
        ])
        expect(screen.totals).toEqual({
            requests: 16,
            mutations: 6,
            streamOpens: 3,
            rateLimitRefusals: 4,
            bytesIn: 1110,
            bytesOut: 2220,
            sampleCount: 3,
        })
        expect(screen.sampleCount).toBe(3)
    })

    it('keeps an empty store empty with null totals and unknown quota usage', () => {
        const screen = aggregateAppUsage({ rows: [], range: '1h', now: NOW })

        expect(screen.series).toEqual([])
        expect(screen.totals).toBeNull()
        expect(screen.sampleCount).toBe(0)
        expect(screen.quota.used).toEqual({ requests: null, mutations: null })
        expect(screen.quota.remaining).toEqual({
            requests: null,
            mutations: null,
        })
        expect(screen.quota.source).toBe(runtimeAppUsageQuotaDefaults.source)
        expect(screen.quota.requestMax).toBe(
            runtimeAppUsageQuotaDefaults.requestMax
        )
        expect(screen.quota.mutationMax).toBe(
            runtimeAppUsageQuotaDefaults.mutationMax
        )
    })

    it('treats measured zero rows as real zero buckets, not missing data', () => {
        const screen = aggregateAppUsage({
            rows: [row()],
            range: '24h',
            now: NOW,
        })

        expect(screen.totals).toEqual({
            requests: 0,
            mutations: 0,
            streamOpens: 0,
            rateLimitRefusals: 0,
            bytesIn: 0,
            bytesOut: 0,
            sampleCount: 1,
        })
        expect(screen.sampleCount).toBe(1)
        expect(screen.quota.used).toEqual({ requests: 0, mutations: 0 })
        expect(screen.quota.remaining).toEqual({
            requests: runtimeAppUsageQuotaDefaults.requestMax,
            mutations: runtimeAppUsageQuotaDefaults.mutationMax,
        })
    })

    it('counts only buckets inside the quota windows and clamps remaining at zero', () => {
        const rows = [
            row({
                bucketStart: new Date('2026-12-15T11:50:00.000Z'),
                requests: 1000,
                mutations: 500,
            }),
            row({
                bucketStart: new Date('2026-12-15T11:59:30.000Z'),
                requests: 130,
                mutations: 10,
            }),
        ]

        const screen = aggregateAppUsage({ rows, range: '1h', now: NOW })

        expect(screen.totals?.requests).toBe(1130)
        expect(screen.quota.used).toEqual({ requests: 130, mutations: 10 })
        expect(screen.quota.remaining).toEqual({ requests: 0, mutations: 20 })
    })
})
