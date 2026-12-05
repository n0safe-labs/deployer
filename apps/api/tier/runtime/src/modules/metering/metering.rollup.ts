import {
    METERING_DAILY_RETENTION_DAYS,
    METERING_RETENTION_DAYS,
    type MeteringResolution,
    type MeteringRollup,
    type MeteringSample,
} from './metering.types'

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

export function floorBucket(
    at: Date,
    resolution: MeteringResolution
): Date {
    const ms = at.getTime()
    return resolution === 'hour'
        ? new Date(Math.floor(ms / HOUR_MS) * HOUR_MS)
        : new Date(Math.floor(ms / DAY_MS) * DAY_MS)
}

export function bucketEnd(
    start: Date,
    resolution: MeteringResolution
): Date {
    return new Date(
        start.getTime() + (resolution === 'hour' ? HOUR_MS : DAY_MS)
    )
}

function maxNullable(
    current: number | null,
    next: number | null | undefined
): number | null {
    if (typeof next !== 'number' || !Number.isFinite(next)) return current
    return current === null ? next : Math.max(current, next)
}

function keyOf(
    resolution: MeteringResolution,
    sample: MeteringSample,
    bucketStart: Date
): string {
    return [
        resolution,
        sample.serviceId,
        sample.environment,
        String(bucketStart.getTime()),
    ].join('|')
}

/**
 * Fold samples into exact buckets. The result is a REPLACEMENT for a bucket,
 * never an increment: calling it twice with the same samples yields the same
 * rows, which is what makes an overlapping rollup safe.
 *
 * Every sample contributes to exactly one bucket at each resolution, so a
 * sample near a boundary cannot be counted twice.
 */
export function buildRollups(
    samples: readonly MeteringSample[],
    resolution: MeteringResolution
): MeteringRollup[] {
    const buckets = new Map<
        string,
        MeteringRollup & { projectId: string; serviceId: string }
    >()

    for (const sample of samples) {
        const start = floorBucket(sample.sampledAt, resolution)
        const key = keyOf(resolution, sample, start)
        const existing = buckets.get(key)
        if (existing === undefined) {
            buckets.set(key, {
                resolution,
                bucketStart: start,
                bucketEnd: bucketEnd(start, resolution),
                projectId: sample.projectId,
                serviceId: sample.serviceId,
                environment: sample.environment,
                cpuCoreSeconds: sample.cpuCoreSeconds,
                memoryByteSeconds: sample.memoryByteSeconds,
                networkRxBytes: sample.networkRxBytes,
                networkTxBytes: sample.networkTxBytes,
                blockReadBytes: sample.blockReadBytes,
                blockWriteBytes: sample.blockWriteBytes,
                runningReplicasMax: sample.runningReplicas,
                sampleCount: 1,
                storageBytesMax: sample.storageBytes,
                hostDiskUsedBytesMax: sample.hostDiskUsedBytes,
                hostDiskTotalBytesMax: sample.hostDiskTotalBytes,
            })
            continue
        }

        existing.cpuCoreSeconds += sample.cpuCoreSeconds
        existing.memoryByteSeconds += sample.memoryByteSeconds
        existing.networkRxBytes += sample.networkRxBytes
        existing.networkTxBytes += sample.networkTxBytes
        existing.blockReadBytes += sample.blockReadBytes
        existing.blockWriteBytes += sample.blockWriteBytes
        existing.runningReplicasMax = Math.max(
            existing.runningReplicasMax,
            sample.runningReplicas
        )
        existing.sampleCount += 1
        existing.storageBytesMax = maxNullable(
            existing.storageBytesMax,
            sample.storageBytes
        )
        existing.hostDiskUsedBytesMax = maxNullable(
            existing.hostDiskUsedBytesMax,
            sample.hostDiskUsedBytes
        )
        existing.hostDiskTotalBytesMax = maxNullable(
            existing.hostDiskTotalBytesMax,
            sample.hostDiskTotalBytes
        )
    }

    return [...buckets.values()]
}

/** The hour and day buckets a normal sweep rebuilds (current and previous). */
export function bucketsToRebuild(
    now: Date
): { hours: Date[]; days: Date[] } {
    const currentHour = floorBucket(now, 'hour')
    const currentDay = floorBucket(now, 'day')
    return {
        hours: [
            new Date(currentHour.getTime() - HOUR_MS),
            currentHour,
        ],
        days: [new Date(currentDay.getTime() - DAY_MS), currentDay],
    }
}

/** Every distinct day bucket present in a sample window (used on restart). */
export function daysInSamples(
    samples: readonly MeteringSample[]
): Date[] {
    const days = new Set<number>()
    for (const sample of samples) {
        days.add(floorBucket(sample.sampledAt, 'day').getTime())
    }
    return [...days].sort((a, b) => a - b).map((ms) => new Date(ms))
}

export function retentionCutoffs(now: Date): {
    samplesBefore: Date
    hourlyBefore: Date
    dailyBefore: Date
} {
    return {
        samplesBefore: new Date(
            now.getTime() - METERING_RETENTION_DAYS * DAY_MS
        ),
        hourlyBefore: new Date(
            now.getTime() - METERING_RETENTION_DAYS * DAY_MS
        ),
        dailyBefore: new Date(
            now.getTime() - METERING_DAILY_RETENTION_DAYS * DAY_MS
        ),
    }
}

/** Core-seconds → CPU-hours, the unit the usage screen states. */
export function toCpuHours(coreSeconds: number): number {
    return coreSeconds / 3600
}

/** Byte-seconds → GiB-hours, the unit the usage screen states. */
export function toMemoryGibHours(byteSeconds: number): number {
    return byteSeconds / (1024 ** 3 * 3600)
}

export function roundUsage(value: number, places = 6): number {
    if (!Number.isFinite(value)) return 0
    const factor = 10 ** places
    return Math.round(value * factor) / factor
}
