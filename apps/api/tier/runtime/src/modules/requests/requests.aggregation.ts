import type {
    RequestsBucket,
    RequestsCount,
    RequestsStatusClass,
    RequestsStatusClassCount,
    RequestsSummary,
} from '@deployer/runtime-contracts/modules/requests'

import {
    REQUESTS_STATUS_CLASSES,
    type RequestEventRecord,
    type RequestsWindow,
} from './requests.types'

const TOP_LIMIT = 10
/** A chart never gets more than this many points, even from a malformed window. */
const MAX_BUCKETS = 200

/** Nearest-rank percentile: the smallest value whose rank covers `p`. */
export function percentile(
    sortedValues: readonly number[],
    p: number
): number | null {
    if (sortedValues.length === 0) return null
    const clamped = Math.min(1, Math.max(0, p))
    const rank = Math.max(1, Math.ceil(clamped * sortedValues.length))
    return sortedValues[Math.min(sortedValues.length - 1, rank - 1)] ?? null
}

function topCounts(
    events: readonly RequestEventRecord[],
    select: (event: RequestEventRecord) => string | null
): RequestsCount[] {
    const counts = new Map<string, number>()
    for (const event of events) {
        const value = select(event)
        if (value === null || value === '') continue
        counts.set(value, (counts.get(value) ?? 0) + 1)
    }
    return [...counts.entries()]
        .map(([value, count]) => ({ value, count }))
        .sort(
            (left, right) =>
                right.count - left.count ||
                left.value.localeCompare(right.value)
        )
        .slice(0, TOP_LIMIT)
}

function statusClassCounts(
    events: readonly RequestEventRecord[]
): RequestsStatusClassCount[] {
    const counts = new Map<RequestsStatusClass, number>(
        REQUESTS_STATUS_CLASSES.map((statusClass) => [statusClass, 0])
    )
    for (const event of events) {
        counts.set(event.statusClass, (counts.get(event.statusClass) ?? 0) + 1)
    }
    const total = events.length
    return REQUESTS_STATUS_CLASSES.map((statusClass) => {
        const count = counts.get(statusClass) ?? 0
        return {
            statusClass,
            count,
            rate: total === 0 ? 0 : count / total,
        }
    })
}

function bytesOf(events: readonly RequestEventRecord[]): number {
    return events.reduce((sum, event) => sum + (event.bytes ?? 0), 0)
}

/**
 * Bucket the events into the selected window.
 *
 * Every bucket in the window is emitted, including empty ones, so a quiet minute
 * reads as zero requests rather than a line that jumps over it. `from` is the
 * anchor, so two reads of the same window produce the same x positions.
 */
export function buildTimeline(
    events: readonly RequestEventRecord[],
    window: RequestsWindow
): RequestsBucket[] {
    const span = Math.max(1, window.to.getTime() - window.from.getTime())
    const bucketMs = Math.max(1000, window.bucketMs)
    const count = Math.min(MAX_BUCKETS, Math.max(1, Math.ceil(span / bucketMs)))
    const buckets = Array.from({ length: count }, (_, index) => ({
        startMs: window.from.getTime() + index * bucketMs,
        requests: 0,
        errors: 0,
        bytes: 0,
        durations: [] as number[],
    }))

    for (const event of events) {
        const index = Math.min(
            count - 1,
            Math.max(
                0,
                Math.floor(
                    (event.occurredAt.getTime() - window.from.getTime()) /
                        bucketMs
                )
            )
        )
        const bucket = buckets[index]
        if (bucket === undefined) continue
        bucket.requests += 1
        if (event.status >= 500) bucket.errors += 1
        if (event.bytes !== null) bucket.bytes += event.bytes
        if (event.durationMs !== null) bucket.durations.push(event.durationMs)
    }

    return buckets.map((bucket) => {
        bucket.durations.sort((left, right) => left - right)
        return {
            bucketStart: new Date(bucket.startMs).toISOString(),
            requests: bucket.requests,
            errors: bucket.errors,
            bytes: bucket.bytes,
            p95DurationMs: percentile(bucket.durations, 0.95),
        }
    })
}

/**
 * The aggregate math over one bounded sample.
 *
 * Error rate is 5xx only: a 404 is a client mistake the screen reports as a 4xx
 * bucket, not an ingress failure. Latency is nearest-rank p50/p95 over the events
 * that reported a duration. `bytes` is null when no event reported a size, so the
 * screen can say "not reported" instead of inventing zero.
 */
export function aggregateRequestEvents(
    events: readonly RequestEventRecord[],
    window: RequestsWindow
): RequestsSummary {
    const inWindow = events.filter(
        (event) =>
            event.occurredAt.getTime() >= window.from.getTime() &&
            event.occurredAt.getTime() <= window.to.getTime()
    )
    const durations = inWindow
        .map((event) => event.durationMs)
        .filter((value): value is number => value !== null)
        .sort((left, right) => left - right)
    const total = inWindow.length
    const errors = inWindow.filter((event) => event.status >= 500).length
    const sized = inWindow.filter((event) => event.bytes !== null)
    const first = inWindow.reduce<Date | null>(
        (earliest, event) =>
            earliest === null || event.occurredAt < earliest
                ? event.occurredAt
                : earliest,
        null
    )
    const last = inWindow.reduce<Date | null>(
        (latest, event) =>
            latest === null || event.occurredAt > latest
                ? event.occurredAt
                : latest,
        null
    )

    return {
        total,
        errors,
        errorRate: total === 0 ? 0 : errors / total,
        bytes: sized.length === 0 ? null : bytesOf(sized),
        p50DurationMs: percentile(durations, 0.5),
        p95DurationMs: percentile(durations, 0.95),
        firstAt: first === null ? null : first.toISOString(),
        lastAt: last === null ? null : last.toISOString(),
        statusClasses: statusClassCounts(inWindow),
        timeline: buildTimeline(inWindow, window),
        topHosts: topCounts(inWindow, (event) => event.host),
        topPaths: topCounts(inWindow, (event) => event.path),
        topRouters: topCounts(inWindow, (event) => event.router),
    }
}
