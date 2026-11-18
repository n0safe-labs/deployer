import type { ClusterNodeResourceSample } from '@deployer/nest-schema/global/fleet/cluster'

export type NodeMetricPoint = {
    /** Bucket start, ISO 8601. */
    at: string
    cpuUsage: number | null
    memoryUsage: number | null
}

export type NodeMetricSampleRow = {
    reportedAt: Date
    metrics: ClusterNodeResourceSample
}

/** Points a chart can draw without lying: more buckets than this and the line is granularity, not history. */
const DEFAULT_MAX_BUCKETS = 60

/**
 * Bucket the samples of one window for a chart. A bucket with no sample is
 * `null` — the chart draws a gap instead of a straight line through an outage
 * (wave-4 23 D6). Buckets average their samples; the window is closed at `end`.
 */
export function bucketNodeSamples(
    samples: readonly NodeMetricSampleRow[],
    options: {
        end: Date
        windowMinutes: number
        maxBuckets?: number
    }
): NodeMetricPoint[] {
    const { end, windowMinutes } = options
    const maxBuckets = options.maxBuckets ?? DEFAULT_MAX_BUCKETS
    const bucketMinutes = Math.max(1, Math.ceil(windowMinutes / maxBuckets))
    const bucketMs = bucketMinutes * 60_000
    const start = end.getTime() - windowMinutes * 60_000
    const count = Math.max(1, Math.ceil((end.getTime() - start) / bucketMs))

    const sums = Array.from({ length: count }, () => ({
        cpu: 0,
        memory: 0,
        n: 0,
    }))

    for (const sample of samples) {
        const index = Math.floor(
            (sample.reportedAt.getTime() - start) / bucketMs
        )
        const bucket = sums[index]
        if (bucket === undefined) continue
        bucket.cpu += sample.metrics.cpuUsage
        bucket.memory += sample.metrics.memoryUsage
        bucket.n += 1
    }

    return sums.map((bucket, index) => ({
        at: new Date(start + index * bucketMs).toISOString(),
        cpuUsage: bucket.n === 0 ? null : bucket.cpu / bucket.n,
        memoryUsage: bucket.n === 0 ? null : bucket.memory / bucket.n,
    }))
}
