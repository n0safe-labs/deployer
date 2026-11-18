'use client'

import dynamic from 'next/dynamic'

import { EmptyState } from '@/components/dashboard'
import { MARKER_AXIS_WIDTH } from '@/components/dashboard/chart-geometry'
import { ContentReserve } from '@/components/dashboard/Skeletons'
import {
    statusLabel,
    statusToneClasses,
    statusToneFrom,
} from '@/components/dashboard/status'
import type {
    CompareMode,
    Granularity,
    TimeRange,
} from '@/domains/analytics/types'
import { formatNumber } from '@/lib/format'
import { formatAbsolute } from '@/lib/format/time'
import { cn } from '@/lib/utils'
import { AuthDashboardDeployments, AuthDashboardProjects } from '@/routes'

import {
    planRunMarkers,
    type RunMarker,
    type RunMarkerSource,
} from '../_utils/markers'
import { bucketLabel, bucketMs } from '../_utils/range'
import { readingOf } from '../_utils/reading'

import { RegionBody } from './region-body'

import type {
    ChartRow,
    ChartSeries,
} from '@/components/dashboard/chart-frame'

/**
 * `recharts` is this chunk, not the analytics page's: the reading sentence, the
 * empty state and the run lane paint from data the page already has, and the
 * plot swaps into a reserve of its own height (`wave-4/40` §5 feature 4).
 *
 * `ssr: false` is correct here — the page is client-only (the streams are the
 * reads), and the server has no data point to render anyway.
 */
const ChartFrame = dynamic(
    () =>
        import('@/components/dashboard/chart-frame').then(
            (mod) => mod.ChartFrame
        ),
    {
        ssr: false,
        loading: () => (
            <ContentReserve
                shape="detail"
                count={1}
                label="Loading the deployment chart…"
            />
        ),
    }
)


/**
 * Series tones come from the status family, not `--chart-*`: a rollback is a
 * failure and has one colour everywhere else in the console. The legend carries
 * the unit ("Deployments (runs)") so no number renders without one.
 */
const SERIES: readonly ChartSeries[] = [
    { key: 'deployments', label: 'Deployments', tone: 'live' },
    { key: 'rollbacks', label: 'Rollbacks', tone: 'danger' },
]

/** Runs the API actually recorded per bucket (zero is a count, not a gap here). */
interface DeploymentBucketRow {
    timestamp: string | Date
    deploymentsCount: number
    rollbackCount: number
}

const plural = (n: number, one: string, many: string): string =>
    `${formatNumber(n)} ${n === 1 ? one : many}`

/**
 * The runs behind the spikes, on the plot's own x-scale.
 *
 * One tick per run inside the window, toned by the run's OUTCOME, and each tick
 * is a real link — the lane is no longer decorative, so a failed run is both
 * visible and one press from its record. `xPercent` is measured against the
 * payload's bucket window (not the browser clock), and the lane is inset by
 * `MARKER_AXIS_WIDTH` so a tick lands on its bar rather than under the Y axis.
 */
function RunLane({ markers }: { markers: RunMarker[] }) {
    return (
        <div className="mt-1 hidden md:block">
            <div
                className="bg-muted/40 relative h-4 rounded-sm"
                data-testid="run-lane"
                // ChartFrame insets its plot by the Y axis; the lane copies it.
                style={{ marginLeft: MARKER_AXIS_WIDTH }}
            >
                {markers.map((marker) => {
                    const name = `${marker.serviceName} · ${statusLabel(marker.status)} · ${formatAbsolute(marker.at)}`
                    return (
                        <AuthDashboardDeployments.Link
                            key={marker.id}
                            search={{ deploymentId: marker.id }}
                            aria-label={name}
                            title={name}
                            className={cn(
                                'focus-visible:ring-ring absolute top-0 h-4 w-1 -translate-x-1/2 rounded-sm focus-visible:ring-2 focus-visible:outline-none',
                                statusToneClasses[statusToneFrom(marker.status)]
                            )}
                            style={{ left: `${String(marker.xPercent)}%` }}
                        />
                    )
                })}
            </div>
            <p className="text-muted-foreground mt-1 text-xs">
                {plural(markers.length, 'run', 'runs')} marked under the axis,
                toned by outcome. Each tick opens its run.
            </p>
        </div>
    )
}

/** Top five keys plus "Other", stated in runs so the split has a unit. */
function BreakdownList({
    rows,
    dimension,
}: {
    rows: readonly {
        key: string
        deployments: number
        rollbacks: number
        other: boolean
    }[]
    dimension: 'service' | 'project'
}) {
    return (
        <dl className="border-border/60 mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t pt-2 text-xs">
            <dt className="text-muted-foreground">
                Deployments per {dimension}
            </dt>
            {rows.map((row) => (
                <dd key={row.key} className={row.other ? 'italic' : undefined}>
                    <span className="font-medium">{row.key}</span>{' '}
                    <span className="text-muted-foreground tabular-nums">
                        {plural(row.deployments, 'run', 'runs')}
                        {row.rollbacks > 0
                            ? ` · ${plural(row.rollbacks, 'rollback', 'rollbacks')}`
                            : ''}
                    </span>
                </dd>
            ))}
        </dl>
    )
}

/**
 * The chart, the run lane, and the optional split. The reading sentence lives
 * in `../_utils/reading` so its arithmetic has one tested owner.
 */
export function DeploymentActivityCard({
    buckets,
    granularity,
    range,
    rangeLabel,
    bucketWords,
    runs,
    compare,
    previousRuns,
    breakdown,
    breakdownDimension,
    loading,
    error,
    onRetry,
    onWiden,
}: {
    buckets: readonly DeploymentBucketRow[]
    granularity: Granularity
    range: TimeRange
    rangeLabel: string
    /** e.g. "one hour" — the bucket size stated in words, not implied. */
    bucketWords: string
    runs: readonly RunMarkerSource[]
    compare: CompareMode
    /** Runs in the preceding equal-length window; absent when not asked for. */
    previousRuns: number | undefined
    /** Top five keys + "Other"; empty when no dimension was chosen. */
    breakdown: readonly {
        key: string
        deployments: number
        rollbacks: number
        other: boolean
    }[]
    breakdownDimension: 'service' | 'project' | undefined
    loading: boolean
    error: boolean
    onRetry: () => void
    /** Absent when the range is already the widest, so the empty state links out. */
    onWiden: (() => void) | undefined
}) {
    const total = buckets.reduce((sum, b) => sum + b.deploymentsCount, 0)
    const rollbacks = buckets.reduce((sum, b) => sum + b.rollbackCount, 0)

    const first = buckets[0]?.timestamp
    const start = first === undefined ? Number.NaN : new Date(first).getTime()
    const window = Number.isFinite(start)
        ? { start, end: start + buckets.length * bucketMs(granularity) }
        : undefined
    const markers =
        window === undefined ? [] : planRunMarkers(runs, window)

    const rows: ChartRow[] = buckets.map((bucket) => ({
        label: bucketLabel(bucket.timestamp, granularity, range),
        values: {
            deployments: bucket.deploymentsCount,
            rollbacks: bucket.rollbackCount,
        },
    }))

    return (
        <section aria-label="Deployment activity">
            <RegionBody
                loading={loading}
                error={error}
                onRetry={onRetry}
                errorTitle="Deployment activity could not be loaded"
                label="Loading deployment activity…"
                rows={2}
            >
                {total === 0 && rollbacks === 0 ? (
                    <EmptyState
                        title="Nothing was recorded in this range"
                        reason={`The platform recorded no deployment runs in the ${rangeLabel.toLowerCase()}.`}
                        action={
                            onWiden === undefined
                                ? {
                                      label: 'Go to projects',
                                      href: AuthDashboardProjects(),
                                  }
                                : { label: 'Widen the range', onClick: onWiden }
                        }
                    />
                ) : (
                    <>
                        <ChartFrame
                            title="Deployment activity"
                            reading={readingOf({
                                total,
                                rollbacks,
                                runs,
                                compare,
                                previousRuns,
                                rangeLabel,
                                bucketWords,
                            })}
                            unit="runs"
                            axisNote="times in UTC"
                            kind="count"
                            data={rows}
                            series={SERIES}
                            shape="bar"
                        />
                        {markers.length > 0 ? (
                            <RunLane markers={markers} />
                        ) : null}
                        {breakdownDimension === undefined ? null : (
                            <BreakdownList
                                rows={breakdown}
                                dimension={breakdownDimension}
                            />
                        )}
                    </>
                )}
            </RegionBody>
        </section>
    )
}
