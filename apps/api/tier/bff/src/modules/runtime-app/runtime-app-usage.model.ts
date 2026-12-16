import {
    runtimeAppUsageBucketSeconds,
    runtimeAppUsageQuotaDefaults,
    type RuntimeAppUsageRange,
    type RuntimeAppUsageScreen,
} from '@deployer/bff-contracts/modules/runtime-app'

/**
 * Pure aggregation for the app usage screen.
 *
 * Rows are per-minute samples; the screen sums them by bucket start. An empty
 * store stays an empty series with `totals: null` and null quota usage — never
 * a fabricated zero. A measured zero row remains a real zero bucket.
 */

export type RuntimeAppUsageRow = {
    readonly organizationId: string
    readonly bucketStart: Date
    readonly requests: number
    readonly mutations: number
    readonly streamOpens: number
    readonly rateLimitRefusals: number
    readonly bytesIn: number
    readonly bytesOut: number
    readonly serviceId?: string
    readonly projectId?: string | null
}

type RuntimeAppUsageBucket = RuntimeAppUsageScreen['series'][number]

const RANGE_MS: Readonly<Record<RuntimeAppUsageRange, number>> = {
    '1h': 60 * 60 * 1000,
    '24h': 24 * 60 * 60 * 1000,
    '7d': 7 * 24 * 60 * 60 * 1000,
    '30d': 30 * 24 * 60 * 60 * 1000,
}

export function usageRangeStart(range: RuntimeAppUsageRange, now: Date): Date {
    return new Date(now.getTime() - RANGE_MS[range])
}

/** Defense-in-depth tenant filter; the repository already scopes by tenant. */
export function filterUsageRowsForOrganization(
    rows: readonly RuntimeAppUsageRow[],
    organizationId: string
): RuntimeAppUsageRow[] {
    return rows.filter((row) => row.organizationId === organizationId)
}

type MutableBucket = {
    bucketStart: string
    timestamp: number
    requests: number
    mutations: number
    streamOpens: number
    rateLimitRefusals: number
    bytesIn: number
    bytesOut: number
    sampleCount: number
}

export function aggregateAppUsage(input: {
    readonly rows: readonly RuntimeAppUsageRow[]
    readonly range: RuntimeAppUsageRange
    readonly now: Date
}): RuntimeAppUsageScreen {
    const generatedAt = input.now.toISOString()
    const defaults = runtimeAppUsageQuotaDefaults

    if (input.rows.length === 0) {
        return {
            range: input.range,
            bucketSeconds: runtimeAppUsageBucketSeconds,
            series: [],
            totals: null,
            sampleCount: 0,
            quota: {
                source: defaults.source,
                requestWindowMs: defaults.requestWindowMs,
                requestMax: defaults.requestMax,
                mutationWindowMs: defaults.mutationWindowMs,
                mutationMax: defaults.mutationMax,
                maxConcurrency: defaults.maxConcurrency,
                maxStreams: defaults.maxStreams,
                used: { requests: null, mutations: null },
                remaining: { requests: null, mutations: null },
            },
            generatedAt,
        }
    }

    const buckets = new Map<string, MutableBucket>()
    for (const row of input.rows) {
        const bucketStart = row.bucketStart.toISOString()
        const existing = buckets.get(bucketStart)
        if (existing === undefined) {
            buckets.set(bucketStart, {
                bucketStart,
                timestamp: row.bucketStart.getTime(),
                requests: row.requests,
                mutations: row.mutations,
                streamOpens: row.streamOpens,
                rateLimitRefusals: row.rateLimitRefusals,
                bytesIn: row.bytesIn,
                bytesOut: row.bytesOut,
                sampleCount: 1,
            })
        } else {
            existing.requests += row.requests
            existing.mutations += row.mutations
            existing.streamOpens += row.streamOpens
            existing.rateLimitRefusals += row.rateLimitRefusals
            existing.bytesIn += row.bytesIn
            existing.bytesOut += row.bytesOut
            existing.sampleCount += 1
        }
    }

    const ordered = [...buckets.values()].sort(
        (a, b) => a.timestamp - b.timestamp
    )
    const series: RuntimeAppUsageBucket[] = ordered.map((bucket) => ({
        bucketStart: bucket.bucketStart,
        requests: bucket.requests,
        mutations: bucket.mutations,
        streamOpens: bucket.streamOpens,
        rateLimitRefusals: bucket.rateLimitRefusals,
        bytesIn: bucket.bytesIn,
        bytesOut: bucket.bytesOut,
        sampleCount: bucket.sampleCount,
    }))

    const totals = ordered.reduce(
        (sum, bucket) => ({
            requests: sum.requests + bucket.requests,
            mutations: sum.mutations + bucket.mutations,
            streamOpens: sum.streamOpens + bucket.streamOpens,
            rateLimitRefusals: sum.rateLimitRefusals + bucket.rateLimitRefusals,
            bytesIn: sum.bytesIn + bucket.bytesIn,
            bytesOut: sum.bytesOut + bucket.bytesOut,
            sampleCount: sum.sampleCount + bucket.sampleCount,
        }),
        {
            requests: 0,
            mutations: 0,
            streamOpens: 0,
            rateLimitRefusals: 0,
            bytesIn: 0,
            bytesOut: 0,
            sampleCount: 0,
        }
    )

    const requestWindowStart = input.now.getTime() - defaults.requestWindowMs
    const mutationWindowStart = input.now.getTime() - defaults.mutationWindowMs
    const usedRequests = ordered
        .filter((bucket) => bucket.timestamp >= requestWindowStart)
        .reduce((sum, bucket) => sum + bucket.requests, 0)
    const usedMutations = ordered
        .filter((bucket) => bucket.timestamp >= mutationWindowStart)
        .reduce((sum, bucket) => sum + bucket.mutations, 0)

    return {
        range: input.range,
        bucketSeconds: runtimeAppUsageBucketSeconds,
        series,
        totals,
        sampleCount: totals.sampleCount,
        quota: {
            source: defaults.source,
            requestWindowMs: defaults.requestWindowMs,
            requestMax: defaults.requestMax,
            mutationWindowMs: defaults.mutationWindowMs,
            mutationMax: defaults.mutationMax,
            maxConcurrency: defaults.maxConcurrency,
            maxStreams: defaults.maxStreams,
            used: {
                requests: usedRequests,
                mutations: usedMutations,
            },
            remaining: {
                requests: Math.max(0, defaults.requestMax - usedRequests),
                mutations: Math.max(0, defaults.mutationMax - usedMutations),
            },
        },
        generatedAt,
    }
}
