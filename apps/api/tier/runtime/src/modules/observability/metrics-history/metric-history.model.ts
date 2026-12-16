import type { ServiceMetricBucket } from '@deployer/schema/global/runtime/metric-sample'

/** Raw samples are kept for 48 hours; rollups for 30 days by default. */
export const SERVICE_METRIC_RAW_RETENTION_HOURS = 48
export const SERVICE_METRIC_ROLLUP_RETENTION_DAYS = 30
export const SERVICE_METRIC_BUCKET_SECONDS = 300
export const SERVICE_METRIC_COLLECT_INTERVAL_MS = 60_000

export type MetricHistoryStatus = 'available' | 'no_data'
export type MetricHistorySource = 'rollup' | 'raw' | 'none'

export type MetricHistoryOptions = {
    readonly now?: () => Date
    readonly rawRetentionHours?: number
    readonly rollupRetentionDays?: number
    readonly bucketSeconds?: number
}

export type MetricHistoryWindow = {
    readonly rawCutoff: Date
    readonly rollupCutoff: Date
    readonly rawExpiresAt: Date
    readonly rollupExpiresAt: Date
}

export function metricHistoryWindow(
    at: Date,
    options: {
        readonly rawRetentionHours?: number
        readonly rollupRetentionDays?: number
    } = {}
): MetricHistoryWindow {
    const rawHours = Math.max(
        1,
        options.rawRetentionHours ?? SERVICE_METRIC_RAW_RETENTION_HOURS
    )
    const rollupDays = Math.max(
        1,
        options.rollupRetentionDays ?? SERVICE_METRIC_ROLLUP_RETENTION_DAYS
    )
    return {
        rawCutoff: new Date(at.getTime() - rawHours * 3_600_000),
        rollupCutoff: new Date(at.getTime() - rollupDays * 86_400_000),
        rawExpiresAt: new Date(at.getTime() + rawHours * 3_600_000),
        rollupExpiresAt: new Date(at.getTime() + rollupDays * 86_400_000),
    }
}

/** Bucket floor: the inclusive start of `[bucketStart, bucketStart + step)`. */
export function bucketStartOf(at: Date, stepSeconds: number): Date {
    const stepMs = Math.max(1, Math.trunc(stepSeconds)) * 1_000
    return new Date(Math.floor(at.getTime() / stepMs) * stepMs)
}

/**
 * Combine rollup rows into the requested read grid using weighted averages
 * (`sum / samples`), never averaging bucket averages. Exposed for specs.
 */
export function combineMetricBuckets(
    buckets: readonly ServiceMetricBucket[],
    stepSeconds: number
): readonly ServiceMetricBucket[] {
    const groups = new Map<number, ServiceMetricBucket>()
    const stepMs = Math.max(1, Math.trunc(stepSeconds)) * 1000
    for (const bucket of buckets) {
        const key = Math.floor(bucket.at.getTime() / stepMs) * stepMs
        const existing = groups.get(key)
        if (existing === undefined) {
            groups.set(key, {
                at: new Date(key),
                min: bucket.min,
                max: bucket.max,
                avg: bucket.avg,
                sum: bucket.sum,
                samples: bucket.samples,
            })
            continue
        }
        const samples = existing.samples + bucket.samples
        groups.set(key, {
            at: existing.at,
            min: Math.min(existing.min, bucket.min),
            max: Math.max(existing.max, bucket.max),
            avg:
                samples === 0
                    ? existing.avg
                    : (existing.avg * existing.samples +
                          bucket.avg * bucket.samples) /
                      samples,
            sum: existing.sum + bucket.sum,
            samples,
        })
    }
    return [...groups.values()].sort(
        (left, right) => left.at.getTime() - right.at.getTime()
    )
}

/** Empty bucket list is `no_data`, never an available zero series. */
export function metricHistoryStatusOf(
    source: MetricHistorySource,
    bucketCount: number
): MetricHistoryStatus {
    return source === 'none' || bucketCount === 0 ? 'no_data' : 'available'
}
