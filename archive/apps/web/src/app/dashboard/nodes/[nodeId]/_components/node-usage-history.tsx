'use client'

import { EmptyState } from '@/components/dashboard'
import { DeferredLoading } from '@/components/dashboard/DeferredLoading'
import { PageError } from '@/components/dashboard/PageStates'
import { Time } from '@/components/dashboard/relative-time'
import { formatNumber, formatPercent } from '@/lib/format'
import { formatTime } from '@/lib/format/date'
import { cn } from '@/lib/utils'

import type { NodeMetrics } from '../../_utils/node-metrics'

/** One bucket of the API's history read; a bucket with no sample is `null`. */
export interface NodeMetricPoint {
    at: string
    cpuUsage: number | null
    memoryUsage: number | null
}

const PLOT_HEIGHT = 30
const PLOT_WIDTH = 100

/**
 * Split values into contiguous runs so a missing sample breaks the line instead
 * of drawing a straight segment through an outage (wave-4 23 D6).
 */
function runs(values: readonly (number | null)[]): string[] {
    const paths: string[] = []
    let current: string[] = []
    const flush = () => {
        if (current.length > 0) paths.push(current.join(' '))
        current = []
    }
    values.forEach((value, index) => {
        if (value === null || !Number.isFinite(value)) {
            flush()
            return
        }
        const x =
            values.length <= 1 ? 0 : (index / (values.length - 1)) * PLOT_WIDTH
        const share = Math.min(1, Math.max(0, value))
        const y = PLOT_HEIGHT - share * PLOT_HEIGHT
        // Two decimals is geometry, not a printed figure.
        const round = (n: number) => Math.round(n * 100) / 100
        current.push(`${String(round(x))},${String(round(y))}`)
    })
    flush()
    return paths
}

function share(value: number | null): string {
    return value === null ? '—' : formatPercent(value, { scale: 'fraction' })
}

/**
 * The node's own pressure over a window — the one measurement, not a verdict.
 *
 * Every number printed is a sample the engine reported: the latest snapshot is
 * named with its `reportedAt`, the line shows the window the API bucketed, and a
 * minute with no sample is a break in the line and an em dash in the table,
 * never `0 %`.
 */
export function NodeUsageHistory({
    points,
    windowMinutes,
    latest,
    isLoading,
    isError,
    onRetry,
}: {
    /** `undefined` until the read answers — not an empty list. */
    points: readonly NodeMetricPoint[] | undefined
    windowMinutes: number
    /** The newest sample the fleet row carries, or null when the node never reported. */
    latest: NodeMetrics | null
    isLoading: boolean
    isError: boolean
    onRetry: () => void
}) {
    const title = `Reported usage, last ${formatNumber(windowMinutes)} minutes`

    if (points === undefined) {
        return isLoading ? (
            <DeferredLoading busy shape="detail" rows={2} />
        ) : (
            <PageError
                title="Usage history not read"
                message="The node metrics read did not answer, so no line is drawn rather than an empty one."
                onRetry={onRetry}
                register="blocked"
            />
        )
    }

    const reported = points.filter((point) => point.cpuUsage !== null)

    if (reported.length === 0) {
        return (
            <EmptyState
                title={title}
                reason="No resource sample landed in this window, so there is nothing to plot. The node agent reports on the inventory sweep; a silent node is not 0 %."
                docs="fleet"
                compact
            />
        )
    }

    const last = reported[reported.length - 1]
    const reading =
        last === undefined
            ? `${formatNumber(reported.length)} samples`
            : `${share(last.cpuUsage)} CPU and ${share(last.memoryUsage)} memory at the last sample, ${formatNumber(reported.length)} of ${formatNumber(points.length)} buckets with a reading`

    return (
        <figure className="min-w-0 space-y-2">
            <figcaption className="space-y-1">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-sm font-medium">{title}</span>
                    <span className="text-muted-foreground flex items-center gap-3 text-xs">
                        <span className="flex items-center gap-1.5">
                            <span
                                aria-hidden
                                className="inline-block h-0.5 w-3"
                                style={{ backgroundColor: 'var(--chart-1)' }}
                            />
                            CPU
                        </span>
                        <span className="flex items-center gap-1.5">
                            <span
                                aria-hidden
                                className="inline-block h-0.5 w-3"
                                style={{ backgroundColor: 'var(--chart-2)' }}
                            />
                            memory
                        </span>
                    </span>
                </div>
                <p className="text-muted-foreground text-sm">{reading}.</p>
                {latest === null ? null : (
                    <p className="text-muted-foreground text-xs">
                        Latest sample <Time iso={latest.reportedAt} />,{' '}
                        {formatNumber(latest.runningContainers)} running
                        container
                        {latest.runningContainers === 1 ? '' : 's'}.
                    </p>
                )}
            </figcaption>

            <svg
                role="img"
                aria-label={`${title}. ${reading}. The same numbers are in the data table.`}
                viewBox={`0 0 ${String(PLOT_WIDTH)} ${String(PLOT_HEIGHT)}`}
                preserveAspectRatio="none"
                className={cn(
                    'text-border h-16 w-full',
                    isError && 'opacity-60'
                )}
            >
                <line
                    x1="0"
                    y1={PLOT_HEIGHT}
                    x2={PLOT_WIDTH}
                    y2={PLOT_HEIGHT}
                    stroke="currentColor"
                    strokeWidth={0.5}
                    vectorEffect="non-scaling-stroke"
                />
                {runs(points.map((point) => point.cpuUsage)).map(
                    (path, index) => (
                        <polyline
                            key={`cpu-${String(index)}`}
                            points={path}
                            fill="none"
                            stroke="var(--chart-1)"
                            strokeWidth={1.5}
                            vectorEffect="non-scaling-stroke"
                        />
                    )
                )}
                {runs(points.map((point) => point.memoryUsage)).map(
                    (path, index) => (
                        <polyline
                            key={`memory-${String(index)}`}
                            points={path}
                            fill="none"
                            stroke="var(--chart-2)"
                            strokeWidth={1.5}
                            strokeDasharray="4 3"
                            vectorEffect="non-scaling-stroke"
                        />
                    )
                )}
            </svg>

            <details>
                <summary className="cursor-pointer text-xs font-medium">
                    Data table
                </summary>
                <div className="overflow-x-auto">
                    <table className="mt-2 w-full text-left text-xs">
                        <caption className="sr-only">
                            {title}: sampled CPU and memory per bucket
                        </caption>
                        <thead className="text-muted-foreground">
                            <tr>
                                <th scope="col" className="py-1 pr-3 font-medium">
                                    Bucket
                                </th>
                                <th
                                    scope="col"
                                    className="py-1 pl-3 text-right font-medium"
                                >
                                    CPU
                                </th>
                                <th
                                    scope="col"
                                    className="py-1 pl-3 text-right font-medium"
                                >
                                    Memory
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {points.map((point) => (
                                <tr
                                    key={point.at}
                                    className="border-border/40 border-t"
                                >
                                    <th
                                        scope="row"
                                        className="py-1 pr-3 font-normal tabular-nums"
                                    >
                                        {formatTime(point.at)}
                                    </th>
                                    <td className="py-1 pl-3 text-right tabular-nums">
                                        {share(point.cpuUsage)}
                                    </td>
                                    <td className="py-1 pl-3 text-right tabular-nums">
                                        {share(point.memoryUsage)}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </details>
        </figure>
    )
}
