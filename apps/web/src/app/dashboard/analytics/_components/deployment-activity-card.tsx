'use client'

import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import {
    ChartContainer,
    ChartLegend,
    ChartLegendContent,
    ChartTooltip,
    ChartTooltipContent,
    type ChartConfig,
} from '@n0safe-labs/ui/components/shadcn/chart'

import { statusToneClasses, statusToneFrom } from '@/components/dashboard'
import { formatTime } from '@/lib/format/date'
import { cn } from '@/lib/utils'
import { AuthDashboardDeployments, AuthDashboardProjects } from '@/routes'

import { compareToPrevious } from '../_utils/compare'
import { selectAnalyticsCardState } from '../_utils/history-state'
import type { BreakdownRow } from '../_utils/breakdown'
import type { RunMarker } from '../_utils/markers'

import { CardBody, DataSourceBadge, NotRecordedNotice } from './card-states'

import type { CompareMode } from '@/domains/analytics/types'

/**
 * Semantic tokens, not `--chart-*`: those five are neighbouring purple hues, so
 * a deployment and a rollback sat 22° apart — and a rollback is a failure, which
 * already has a colour everywhere else in the console. The dash on the rollback
 * bar is the second, non-colour channel (WCAG 1.4.1).
 */
const config = {
    deployments: { label: 'Deployments (runs)', color: 'var(--status-live)' },
    rollbacks: {
        label: 'Rollbacks (runs)',
        color: 'var(--status-danger)',
    },
} satisfies ChartConfig

export interface DeploymentBucket {
    label: string
    deployments: number
    rollbacks: number
}

const plural = (n: number, one: string, many: string): string =>
    `${String(n)} ${n === 1 ? one : many}`

function BucketTable({ buckets }: { buckets: DeploymentBucket[] }) {
    return (
        <table className="w-full text-left text-xs">
            <caption className="sr-only">
                Deployments and rollbacks per bucket
            </caption>
            <thead className="text-muted-foreground">
                <tr>
                    <th scope="col" className="py-1 pr-3 font-medium">
                        Bucket
                    </th>
                    <th scope="col" className="py-1 pr-3 font-medium">
                        Deployments
                    </th>
                    <th scope="col" className="py-1 font-medium">
                        Rollbacks
                    </th>
                </tr>
            </thead>
            <tbody>
                {buckets.map((b) => (
                    <tr key={b.label} className="border-border/40 border-t">
                        <th scope="row" className="py-1 pr-3 font-normal">
                            {b.label}
                        </th>
                        <td className="py-1 pr-3 tabular-nums">
                            {b.deployments}
                        </td>
                        <td className="py-1 tabular-nums">{b.rollbacks}</td>
                    </tr>
                ))}
            </tbody>
        </table>
    )
}

/**
 * The runs behind the spikes, placed on the same axis.
 *
 * Each tick takes its tone from the run's OUTCOME, using the status table rather
 * than a local colour: every tick used to be `status-idle`, so a failed run looked
 * exactly like a successful one. The lane is inset by the Y-axis width so a tick at
 * 50% lands on the bar at 50%, not 16–20 px to its left.
 *
 * Decorative for assistive tech: the keyboard-reachable list of the same runs sits
 * in the data table, so a tick is never the only way to read a value or reach the run.
 */
function MarkerAxis({ markers }: { markers: RunMarker[] }) {
    return (
        <div
            className="bg-muted/40 relative mt-1 ml-8 h-3 rounded-sm"
            aria-hidden
        >
            {markers.map((marker) => (
                <span
                    key={marker.id}
                    title={`${marker.serviceName === '' ? 'run' : marker.serviceName} · ${marker.status} · ${formatTime(marker.at)}`}
                    className={cn(
                        'absolute top-0 h-3 w-0.5 -translate-x-1/2',
                        statusToneClasses[statusToneFrom(marker.status)]
                    )}
                    style={{ left: `${String(marker.xPercent)}%` }}
                />
            ))}
        </div>
    )
}

/** The folded per-service/project split: top five by volume, then "Other". */
function BreakdownList({
    rows,
    label,
}: {
    rows: BreakdownRow[]
    label: string
}) {
    if (rows.length === 0) return null
    return (
        <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
            <dt className="text-muted-foreground">{label}</dt>
            {rows.map((row) => (
                <dd key={row.key} className={row.other ? 'italic' : undefined}>
                    <span className="font-medium">{row.key}</span>{' '}
                    <span className="text-muted-foreground tabular-nums">
                        {row.deployments}
                        {row.rollbacks > 0 ? ` · ${row.rollbacks} rb` : ''}
                    </span>
                </dd>
            ))}
        </dl>
    )
}

function RunsTable({ markers }: { markers: RunMarker[] }) {
    return (
        <table className="mt-3 w-full text-left text-xs">
            <caption className="text-muted-foreground pb-1 text-left">
                Deployment runs in this range
            </caption>
            <thead className="text-muted-foreground">
                <tr>
                    <th scope="col" className="py-1 pr-3 font-medium">
                        Started
                    </th>
                    <th scope="col" className="py-1 pr-3 font-medium">
                        Service
                    </th>
                    <th scope="col" className="py-1 font-medium">
                        Status
                    </th>
                </tr>
            </thead>
            <tbody>
                {markers.map((marker) => (
                    <tr key={marker.id} className="border-border/40 border-t">
                        <th scope="row" className="py-1 pr-3 font-normal">
                            <AuthDashboardDeployments.Link
                                search={{ deploymentId: marker.id }}
                                className="underline underline-offset-2"
                            >
                                {formatTime(marker.at)}
                            </AuthDashboardDeployments.Link>
                        </th>
                        <td className="py-1 pr-3">
                            {marker.serviceName === ''
                                ? '—'
                                : marker.serviceName}
                        </td>
                        <td className="py-1">{marker.status}</td>
                    </tr>
                ))}
            </tbody>
        </table>
    )
}

/** "▲ up 12% vs the previous period (38 runs)" — never a fabricated −100%. */
function CompareLine({
    compare,
    currentRuns,
    previousRuns,
}: {
    compare: CompareMode
    currentRuns: number
    previousRuns: number | undefined
}) {
    if (compare !== 'previous') return null
    // Absent is "not measured yet", not zero: two different facts.
    if (previousRuns === undefined)
        return (
            <span className="text-muted-foreground">
                · comparison not available yet
            </span>
        )
    const delta = compareToPrevious(currentRuns, previousRuns)
    if (delta.kind === 'no-prior')
        return (
            <span className="text-muted-foreground">
                · no prior data to compare with
            </span>
        )
    if (delta.kind === 'unchanged')
        return (
            <span className="text-muted-foreground">
                · unchanged vs the previous period
            </span>
        )
    return (
        <span className="text-muted-foreground">
            · {delta.direction === 'up' ? '▲ up' : '▼ down'}{' '}
            {String(delta.percent)}% vs the previous period (
            {plural(previousRuns, 'run', 'runs')})
        </span>
    )
}

export function DeploymentActivityCard({
    buckets,
    source,
    rangeLabel,
    bucketWords,
    compare,
    previousRuns,
    markers,
    breakdown,
    breakdownLabel,
    loading,
    error,
    onRetry,
}: {
    buckets: DeploymentBucket[]
    source: string | undefined
    rangeLabel: string
    /** e.g. "one hour" — the bucket size stated in words, not implied. */
    bucketWords: string
    compare: CompareMode
    /** Runs in the preceding equal-length window; absent when the API has none. */
    previousRuns: number | undefined
    markers: RunMarker[]
    /** Top five keys + "Other"; empty when no dimension was chosen. */
    breakdown: BreakdownRow[]
    breakdownLabel: string | undefined
    loading: boolean
    error: boolean
    onRetry: () => void
}) {
    const total = buckets.reduce((s, b) => s + b.deployments, 0)
    const rollbacks = buckets.reduce((s, b) => s + b.rollbacks, 0)
    const state = selectAnalyticsCardState({
        loading,
        error,
        dataSource: source,
        hasData: total > 0 || rollbacks > 0,
    })
    const notRecorded = state === 'not-recorded'
    return (
        <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-3 pb-2">
                <div>
                    <CardTitle className="text-base">
                        Deployment activity
                    </CardTitle>
                    <CardDescription>
                        Deployments and rollbacks per {bucketWords} ·{' '}
                        {rangeLabel} · times in UTC
                    </CardDescription>
                </div>
                <DataSourceBadge source={source} />
            </CardHeader>
            <CardContent>
                <CardBody
                    loading={state === 'loading'}
                    error={state === 'error'}
                    onRetry={onRetry}
                    empty={state === 'empty' || notRecorded}
                    height="h-64"
                    emptyText={
                        notRecorded ? (
                            <NotRecordedNotice willAppear="deployment and rollback counts appear per bucket for the range you pick." />
                        ) : (
                            'No deployments were recorded in this range. Deploy a service, or pick a longer range.'
                        )
                    }
                    emptyAction={
                        notRecorded ? undefined : (
                            <Button asChild size="sm" variant="outline">
                                <AuthDashboardProjects.Link>
                                    Go to projects
                                </AuthDashboardProjects.Link>
                            </Button>
                        )
                    }
                >
                    <p className="text-sm" data-testid="deployment-totals">
                        <span className="font-medium tabular-nums">{total}</span>{' '}
                        {total === 1 ? 'run' : 'runs'} ·{' '}
                        <span className="font-medium tabular-nums">
                            {rollbacks}
                        </span>{' '}
                        {rollbacks === 1 ? 'rollback' : 'rollbacks'}
                        <CompareLine
                            compare={compare}
                            currentRuns={total}
                            previousRuns={previousRuns}
                        />
                    </p>
                    <BreakdownList
                        rows={breakdown}
                        label={breakdownLabel ?? 'Split'}
                    />
                    <ChartContainer
                        config={config}
                        className="hidden h-64 w-full md:block"
                        role="img"
                        aria-label={`Bar chart: ${String(total)} deployments and ${String(rollbacks)} rollbacks over ${rangeLabel}, per ${bucketWords}. ${String(markers.length)} runs are marked on the axis. The same numbers are in the data table.`}
                    >
                        <BarChart data={buckets} accessibilityLayer>
                            <CartesianGrid
                                strokeDasharray="3 3"
                                opacity={0.3}
                                vertical={false}
                            />
                            <XAxis
                                dataKey="label"
                                tick={{ fontSize: 12 }}
                                interval="preserveStartEnd"
                            />
                            <YAxis
                                tick={{ fontSize: 12 }}
                                allowDecimals={false}
                                width={32}
                            />
                            <ChartTooltip content={<ChartTooltipContent />} />
                            <ChartLegend content={<ChartLegendContent />} />
                            <Bar
                                dataKey="deployments"
                                fill="var(--color-deployments)"
                                radius={[2, 2, 0, 0]}
                            />
                            <Bar
                                dataKey="rollbacks"
                                fill="var(--color-rollbacks)"
                                fillOpacity={0.25}
                                stroke="var(--color-rollbacks)"
                                strokeDasharray="3 2"
                                strokeWidth={1.5}
                                radius={[2, 2, 0, 0]}
                            />
                        </BarChart>
                    </ChartContainer>
                    <div className="hidden md:block">
                        {markers.length > 0 ? (
                            <>
                                <MarkerAxis markers={markers} />
                                <p className="text-muted-foreground mt-1 text-xs">
                                    {plural(markers.length, 'run', 'runs')}{' '}
                                    marked on the axis, toned by outcome.
                                    Rollbacks have no per-run marker: the run
                                    list does not record one.
                                </p>
                            </>
                        ) : null}
                    </div>
                    {/* A sighted phone user cannot read 168 bars: below `md` the table is the chart. */}
                    <details className="mt-3 md:hidden" open>
                        <summary className="cursor-pointer text-xs font-medium">
                            Data table
                        </summary>
                        <BucketTable buckets={buckets} />
                        {markers.length > 0 ? (
                            <RunsTable markers={markers} />
                        ) : null}
                    </details>
                    <details className="mt-3 hidden md:block">
                        <summary className="cursor-pointer text-xs font-medium">
                            Data table
                        </summary>
                        <BucketTable buckets={buckets} />
                        {markers.length > 0 ? (
                            <RunsTable markers={markers} />
                        ) : null}
                    </details>
                </CardBody>
            </CardContent>
        </Card>
    )
}
