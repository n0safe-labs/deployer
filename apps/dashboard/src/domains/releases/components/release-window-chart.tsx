import type {
    ReleaseInsightEvent,
    ReleaseInsights,
} from '@deployer/bff-contracts'

import {
    axisClock,
    eventFraction,
    eventMarkerLabel,
    laneMessage,
    markerTone,
    type MarkerTone,
} from '../models'

const WIDTH = 640

/** The lane's paint families, on the console's own tokens (never a literal colour). */
const MARKER_FILL: Record<MarkerTone, string> = {
    positive: 'fill-live',
    destructive: 'fill-fault',
    live: 'fill-motion',
    muted: 'fill-muted-foreground',
}

type Bucket = ReleaseInsights['series'][number]

/**
 * Deployments and rollbacks per bucket, with the deploy/rollback marker lane beneath.
 *
 * The bars are the per-bucket counts; every value also appears in the page's table, because
 * a bar alone says nothing to a screen reader. The lane places one tick per event on the
 * same [first, last] bucket window, toned by the outcome the server stored. Empty, unknown
 * and truncated lanes each say which they are — never a silent blank.
 */
export function ReleaseWindowChart({
    title,
    buckets,
    events,
    eventsChecked,
    eventsTruncated,
    height = 240,
    className,
}: {
    /** What the chart shows, e.g. "Deployments and rollbacks per day". */
    title: string
    buckets: readonly Bucket[]
    events: readonly ReleaseInsightEvent[]
    /** False when `notChecked` named the events source: unknown, not empty. */
    eventsChecked: boolean
    eventsTruncated: boolean
    height?: number
    className?: string
}) {
    const message = laneMessage({
        eventsChecked,
        eventCount: events.length,
        eventsTruncated,
    })

    const times = buckets
        .map((bucket) => Date.parse(bucket.at))
        .filter((time) => Number.isFinite(time))

    if (buckets.length === 0 || times.length === 0) {
        return (
            <figure className={className}>
                <p className="text-sm font-medium">{title}</p>
                <p className="text-muted-foreground py-8 text-center text-sm">
                    No deployment buckets in this range, so there is no timeline
                    to place the markers on.
                </p>
                {message === null ? null : (
                    <p className="text-muted-foreground text-xs">{message}</p>
                )}
            </figure>
        )
    }

    const firstAt = Math.min(...times)
    const lastAt = Math.max(...times)
    const span = lastAt - firstAt
    // The bucket grid: each bucket is one slot wide, and its stored timestamp is the
    // START of the slot. A marker is placed on the same grid by extending the window
    // half a slot on both sides, so a tick at 14:03 sits under the 14:00 bar rather
    // than half a slot to its left. One bucket pins every marker to the middle.
    const gap = buckets.length > 1 ? span / (buckets.length - 1) : 0
    const laneFrom = firstAt - gap / 2
    const laneTo = lastAt + gap / 2
    const yMax = niceMax(
        Math.max(
            1,
            ...buckets.map((bucket) =>
                Math.max(bucket.releases, bucket.rollbacks)
            )
        )
    )

    const plot = {
        left: 40,
        right: WIDTH - 8,
        top: 10,
        bottom: height - 72,
    }
    const lane = { y: plot.bottom + 32, height: 12 }
    const y = (value: number) =>
        plot.bottom - (value / yMax) * (plot.bottom - plot.top)
    const slot = (plot.right - plot.left) / buckets.length
    /** The centre of bucket `index`'s slot — bars, axis labels and markers share it. */
    const centreOf = (index: number) => plot.left + (index + 0.5) * slot
    const barWidth = Math.min(18, slot * 0.28)

    const tickIndexes = [
        ...new Set([
            0,
            Math.floor((buckets.length - 1) / 2),
            buckets.length - 1,
        ]),
    ]
    const tick = (index: number) => buckets[index]
    const totalReleases = buckets.reduce(
        (sum, bucket) => sum + bucket.releases,
        0
    )
    const totalRollbacks = buckets.reduce(
        (sum, bucket) => sum + bucket.rollbacks,
        0
    )
    const summary = `${title}: ${String(buckets.length)} bucket${buckets.length === 1 ? '' : 's'}, ${String(totalReleases)} deployments and ${String(totalRollbacks)} rollbacks, ${String(events.length)} markers toned by the stored outcome.`

    return (
        <figure className={className} aria-description={summary}>
            <figcaption className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <span className="text-sm font-medium">{title}</span>
                <span className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                    <span className="flex items-center gap-1.5">
                        <span
                            aria-hidden
                            className="bg-live inline-block size-2 rounded-full"
                        />
                        Deployments
                    </span>
                    <span className="flex items-center gap-1.5">
                        <span
                            aria-hidden
                            className="bg-fault inline-block size-2 rounded-full"
                        />
                        Rollbacks
                    </span>
                </span>
            </figcaption>
            <svg
                viewBox={`0 0 ${String(WIDTH)} ${String(height)}`}
                className="mt-2 block w-full"
                role="img"
                aria-label={title}
            >
                {[0, 0.5, 1].map((ratio) => {
                    const value = yMax * ratio
                    return (
                        <g key={`y-${String(ratio)}`}>
                            <line
                                x1={plot.left}
                                x2={plot.right}
                                y1={y(value)}
                                y2={y(value)}
                                className="stroke-border"
                                strokeWidth={1}
                                strokeDasharray={
                                    ratio === 0 ? undefined : '3 4'
                                }
                            />
                            <text
                                x={plot.left - 6}
                                y={y(value)}
                                textAnchor="end"
                                dominantBaseline="middle"
                                fontSize={11}
                                className="fill-muted-foreground"
                            >
                                {String(Math.round(value))}
                            </text>
                        </g>
                    )
                })}
                {tickIndexes.map((index) => {
                    const bucket = tick(index)
                    if (bucket === undefined) return null
                    return (
                        <text
                            key={`x-${bucket.at}`}
                            x={centreOf(index)}
                            y={plot.bottom + 14}
                            textAnchor="middle"
                            fontSize={11}
                            className="fill-muted-foreground"
                        >
                            {axisClock(bucket.at, span)}
                        </text>
                    )
                })}
                {buckets.map((bucket, index) => {
                    const left = centreOf(index) - (barWidth * 2 + 2) / 2
                    return (
                        <g key={bucket.at}>
                            <rect
                                x={left}
                                y={y(bucket.releases)}
                                width={barWidth}
                                height={Math.max(
                                    0,
                                    plot.bottom - y(bucket.releases)
                                )}
                                className="fill-live"
                            />
                            <rect
                                x={left + barWidth + 2}
                                y={y(bucket.rollbacks)}
                                width={barWidth}
                                height={Math.max(
                                    0,
                                    plot.bottom - y(bucket.rollbacks)
                                )}
                                className="fill-fault"
                            />
                            <title>
                                {axisClock(bucket.at, span)}:{' '}
                                {String(bucket.releases)} deployments,{' '}
                                {String(bucket.rollbacks)} rollbacks
                            </title>
                        </g>
                    )
                })}
                <text
                    x={plot.left}
                    y={lane.y - 5}
                    fontSize={10}
                    className="fill-muted-foreground"
                >
                    Events
                </text>
                <line
                    x1={plot.left}
                    x2={plot.right}
                    y1={lane.y + lane.height}
                    y2={lane.y + lane.height}
                    className="stroke-border"
                    strokeWidth={1}
                />
                {events.map((event) => {
                    const fraction = eventFraction(event.at, laneFrom, laneTo)
                    if (fraction === null) return null
                    const centre =
                        plot.left + fraction * (plot.right - plot.left)
                    const label = eventMarkerLabel(event)
                    return (
                        <g key={event.id} role="img" aria-label={label}>
                            <title>{label}</title>
                            <rect
                                x={centre - 1.5}
                                y={lane.y}
                                width={3}
                                height={lane.height}
                                rx={1}
                                className={
                                    MARKER_FILL[markerTone(event.outcome)]
                                }
                            />
                        </g>
                    )
                })}
            </svg>
            {message === null ? null : (
                <p className="text-muted-foreground mt-1 text-xs">{message}</p>
            )}
        </figure>
    )
}

/** Round up to 1, 2, 2.5, 5 × 10ⁿ so the top tick reads cleanly. */
function niceMax(value: number): number {
    if (value <= 0) return 1
    const exponent = Math.floor(Math.log10(value))
    const base = 10 ** exponent
    const fraction = value / base
    const step =
        fraction <= 1
            ? 1
            : fraction <= 2
              ? 2
              : fraction <= 2.5
                ? 2.5
                : fraction <= 5
                  ? 5
                  : 10
    return step * base
}
