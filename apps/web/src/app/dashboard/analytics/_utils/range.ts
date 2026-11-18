import type {
    CompareMode,
    Granularity,
    TimeRange,
} from '@/domains/analytics/types'

export const TIME_RANGES = [
    '1h',
    '6h',
    '12h',
    '1d',
    '3d',
    '7d',
    '30d',
    '90d',
] as const satisfies readonly TimeRange[]

export const TIME_RANGE_LABELS: Record<TimeRange, string> = {
    '1h': 'Last hour',
    '6h': 'Last 6 hours',
    '12h': 'Last 12 hours',
    '1d': 'Last 24 hours',
    '3d': 'Last 3 days',
    '7d': 'Last 7 days',
    '30d': 'Last 30 days',
    '90d': 'Last 90 days',
}

export const COMPARE_LABELS: Record<CompareMode, string> = {
    none: 'No comparison',
    previous: 'Previous period',
}

const HOUR = 3_600_000
const WINDOW_MS: Record<TimeRange, number> = {
    '1h': HOUR,
    '6h': 6 * HOUR,
    '12h': 12 * HOUR,
    '1d': 24 * HOUR,
    '3d': 72 * HOUR,
    '7d': 168 * HOUR,
    '30d': 720 * HOUR,
    '90d': 2160 * HOUR,
}
const BUCKET_MS: Record<Granularity, number> = {
    minute: 60_000,
    hour: HOUR,
    day: 24 * HOUR,
}
/** The API caps a series at 200 buckets. */
const MAX_BUCKETS = 200

/** Length of one bucket; the plot window is the bucket count × this. */
export function bucketMs(granularity: Granularity): number {
    return BUCKET_MS[granularity]
}

/** The next wider range, so an empty chart can offer "widen the range". */
export function widerRange(range: TimeRange): TimeRange | undefined {
    return TIME_RANGES[TIME_RANGES.indexOf(range) + 1]
}

/** Granularities that give 2..200 buckets for a range; `day` is always the fallback. */
export function allowedGranularities(range: TimeRange): Granularity[] {
    const ok = (['minute', 'hour', 'day'] as const).filter((g) => {
        const buckets = WINDOW_MS[range] / BUCKET_MS[g]
        return buckets >= 2 && buckets <= MAX_BUCKETS
    })
    return ok.length > 0 ? ok : ['day']
}

/**
 * The finest granularity the range can afford, and therefore the one to plot.
 *
 * Finest, not coarsest: 7 d can afford hourly buckets, so dropping the reader to
 * per-day throws away resolution the range already paid for. There is no
 * selector any more — one answer per range is the whole point.
 */
export function finestGranularity(range: TimeRange): Granularity {
    return allowedGranularities(range)[0] ?? 'day'
}

/** The `?range=` value: a known range, else the page default. */
export function coerceTimeRange(value: string | null): TimeRange {
    return value !== null && Object.hasOwn(TIME_RANGE_LABELS, value)
        ? (value as TimeRange)
        : '7d'
}

/** The `?compare=` value: only the two declared modes, else `none`. */
export function coerceCompare(value: string | null): CompareMode {
    return value === 'previous' ? 'previous' : 'none'
}

/** The bucket size in words, so the axis's resolution is stated, not implied. */
export function bucketUnit(granularity: Granularity): string {
    return granularity === 'day'
        ? 'one day'
        : granularity === 'hour'
          ? 'one hour'
          : 'one minute'
}

/**
 * Deployment usage is bucketed per day, and its procedure accepts only day-sized
 * windows. A sub-day range is answered with the last 24 hours; the card says so.
 */
export type DeploymentUsageRange = '1d' | '3d' | '7d' | '30d' | '90d'

export function deploymentUsageRange(range: TimeRange): DeploymentUsageRange {
    if (range === '1h' || range === '6h' || range === '12h') return '1d'
    return range
}

const pad = (n: number): string => String(n).padStart(2, '0')
const MONTHS = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
]

/** Deterministic UTC axis label: time within a day, date across days. */
export function bucketLabel(
    value: string | Date,
    granularity: Granularity,
    range: TimeRange
): string {
    const d = new Date(value)
    if (Number.isNaN(d.getTime())) return '—'
    const date = `${MONTHS[d.getUTCMonth()] ?? ''} ${String(d.getUTCDate())}`
    if (granularity === 'day') return date
    const time = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
    return WINDOW_MS[range] <= 24 * HOUR ? time : `${date} ${time}`
}
