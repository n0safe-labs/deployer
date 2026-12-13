import type {
    MetricSeriesAggregation,
    MetricSeriesPoint,
} from '@deployer/bff-contracts'

import {
    formatMetricValue,
    toSeriesSegments,
} from '../models/observability.model'

const WIDTH = 640

/**
 * A stored series on a time-scaled axis.
 *
 * The one thing this chart does that `MetricChart` does not: it NEVER fills a
 * missing bucket. The store omits a bucket that held no sample, and drawing the
 * next point across that hole would turn "the sampler missed a minute" into a
 * straight line that looks measured. Each contiguous run is its own path; a run
 * with one point is a dot.
 *
 * Every number also appears as text (min, max, last and the aria description),
 * because a line alone says nothing to a screen reader.
 */
export function MetricSeriesChart({
    title,
    points,
    aggregation,
    metric,
    height = 200,
    className,
}: {
    /** What the chart shows, e.g. "CPU use, api, last hour". */
    title: string
    points: readonly MetricSeriesPoint[]
    aggregation: MetricSeriesAggregation
    /** The metric name, used to pick the unit. */
    metric: string
    height?: number
    className?: string
}) {
    const format = (value: number) => formatMetricValue(metric, value)
    const segments = toSeriesSegments(points, aggregation)
    const last = points.at(-1)

    if (last === undefined) {
        return (
            <div className={className}>
                <p className="text-sm font-medium">{title}</p>
                <p className="text-muted-foreground py-8 text-center text-sm">
                    No stored data — this is unknown, not zero.
                </p>
            </div>
        )
    }

    const times = points.map((point) => Date.parse(point.at))
    const firstAt = Math.min(...times)
    const lastAt = Math.max(...times)
    const span = Math.max(1, lastAt - firstAt)
    const values = points.map((point) => point[aggregation])
    const dataMin = Math.min(...values)
    const dataMax = Math.max(...values)
    const yMin = Math.min(0, dataMin)
    const yMax = niceMax(Math.max(dataMax, yMin + 1))

    const plot = {
        left: 56,
        right: WIDTH - 12,
        top: 10,
        bottom: height - 24,
    }
    const x = (at: number) =>
        plot.left +
        ((at - firstAt) / (lastAt - firstAt || 1)) * (plot.right - plot.left)
    const y = (value: number) =>
        plot.bottom -
        ((value - yMin) / (yMax - yMin || 1)) * (plot.bottom - plot.top)

    const yTicks = [0, 1 / 3, 2 / 3, 1].map((ratio) => ({
        ratio,
        value: yMin + (yMax - yMin) * ratio,
    }))
    const xTicks =
        lastAt === firstAt ? [firstAt] : [firstAt, firstAt + span / 2, lastAt]

    const summary = `${title}: ${String(points.length)} stored bucket${points.length === 1 ? '' : 's'}; last ${format(last[aggregation])}; min ${format(dataMin)}; max ${format(dataMax)}. A missing bucket is a gap, not a zero.`

    return (
        <figure className={className} aria-description={summary}>
            <figcaption className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <span className="text-sm font-medium">{title}</span>
                <span className="text-muted-foreground flex flex-wrap items-baseline gap-x-4 gap-y-1 text-xs">
                    <span>
                        min{' '}
                        <span className="text-foreground font-medium tabular-nums">
                            {format(dataMin)}
                        </span>
                    </span>
                    <span>
                        max{' '}
                        <span className="text-foreground font-medium tabular-nums">
                            {format(dataMax)}
                        </span>
                    </span>
                    <span>
                        last{' '}
                        <span className="text-foreground font-medium tabular-nums">
                            {format(last[aggregation])}
                        </span>
                    </span>
                </span>
            </figcaption>
            <svg
                viewBox={`0 0 ${String(WIDTH)} ${String(height)}`}
                className="mt-2 block w-full"
                role="img"
                aria-label={title}
            >
                {yTicks.map((tick) => (
                    <g key={`y-${String(tick.ratio)}`}>
                        <line
                            x1={plot.left}
                            x2={plot.right}
                            y1={y(tick.value)}
                            y2={y(tick.value)}
                            stroke="var(--border)"
                            strokeWidth={1}
                            strokeDasharray={
                                tick.ratio === 0 ? undefined : '3 4'
                            }
                        />
                        <text
                            x={plot.left - 8}
                            y={y(tick.value)}
                            textAnchor="end"
                            dominantBaseline="middle"
                            fontSize={11}
                            fill="var(--muted-foreground)"
                        >
                            {format(tick.value)}
                        </text>
                    </g>
                ))}
                {xTicks.map((tick) => (
                    <text
                        key={`x-${String(tick)}`}
                        x={x(tick)}
                        y={height - 6}
                        textAnchor={
                            tick === firstAt
                                ? 'start'
                                : tick === lastAt
                                  ? 'end'
                                  : 'middle'
                        }
                        fontSize={11}
                        fill="var(--muted-foreground)"
                    >
                        {clock(tick, span)}
                    </text>
                ))}
                {segments.map((segment, segmentIndex) => {
                    const coordinates = segment.times.flatMap((at, index) => {
                        const value = segment.values[index]
                        return value === undefined
                            ? []
                            : [{ cx: x(Date.parse(at)), cy: y(value) }]
                    })
                    if (coordinates.length === 1) {
                        const dot = coordinates[0]
                        if (dot === undefined) return null
                        return (
                            <circle
                                key={`dot-${String(segmentIndex)}`}
                                cx={dot.cx}
                                cy={dot.cy}
                                r={2.5}
                                fill="var(--live)"
                            />
                        )
                    }
                    return (
                        <path
                            key={`segment-${String(segmentIndex)}`}
                            d={coordinates
                                .map(
                                    (point, index) =>
                                        `${index === 0 ? 'M' : 'L'}${point.cx.toFixed(2)} ${point.cy.toFixed(2)}`
                                )
                                .join(' ')}
                            fill="none"
                            stroke="var(--live)"
                            strokeWidth={1.75}
                            strokeLinejoin="round"
                            strokeLinecap="round"
                        />
                    )
                })}
            </svg>
            <p className="text-muted-foreground mt-1 text-xs">
                {segments.length > 1
                    ? 'A break in the line is a bucket with no sample; nothing is drawn across it.'
                    : `Buckets of ${String(bucketSeconds(points))} s; each point is a stored bucket.`}
            </p>
        </figure>
    )
}

/** The bucket width the series actually used, from its two closest points. */
function bucketSeconds(points: readonly MetricSeriesPoint[]): number {
    let smallest = Number.POSITIVE_INFINITY
    let previous: number | null = null
    for (const point of points) {
        const at = Date.parse(point.at)
        if (previous !== null) {
            const delta = at - previous
            if (delta > 0 && delta < smallest) smallest = delta
        }
        previous = at
    }
    return Number.isFinite(smallest) ? Math.round(smallest / 1_000) : 0
}

/** `HH:mm` in UTC inside two days; a date beyond that, where a clock alone repeats. */
function clock(at: number, span: number): string {
    const date = new Date(at)
    if (!Number.isFinite(at)) return '—'
    if (span > 2 * 86_400_000) {
        return date.toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            timeZone: 'UTC',
        })
    }
    return date.toLocaleTimeString('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'UTC',
    })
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
