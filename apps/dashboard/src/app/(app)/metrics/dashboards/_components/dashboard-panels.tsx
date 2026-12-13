'use client'

import type {
    MetricSeriesPoint,
    ObservabilityDashboard,
    ObservabilityDashboardPanel,
} from '@deployer/bff-contracts'
import {
    DataTable,
    Panel,
    ReadError,
    Skeleton,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { MetricSeriesChart } from '@/domains/platform-metrics/components/metric-series-chart'
import { useMetricSeries } from '@/domains/platform-metrics/hooks'
import {
    coverageWords,
    formatMetricValue,
    rangeOfSeconds,
} from '@/domains/platform-metrics/models/observability.model'

/**
 * One saved panel, queried with the dashboard's window.
 *
 * The preview is the SAVED configuration, not the draft in the editor: typing a
 * metric name must not fire a query per keystroke, and a panel whose metric has
 * no stored data says so instead of drawing a flat zero.
 */
export function DashboardPanelView({
    dashboard,
    panel,
    anchor,
}: {
    dashboard: ObservabilityDashboard
    panel: ObservabilityDashboardPanel
    anchor: number
}) {
    const window = rangeOfSeconds(dashboard.timeRangeSeconds, anchor)
    const query = useMetricSeries({
        metric: panel.metric,
        serviceId: panel.serviceId,
        from: window.from,
        to: window.to,
        stepSeconds: panel.stepSeconds ?? dashboard.stepSeconds,
    })

    const coverage =
        query.data === undefined
            ? null
            : coverageWords(
                  query.data.coverage,
                  query.data.returnedBuckets,
                  query.data.expectedBuckets
              )
    const points = query.data?.points ?? []
    const last = points[points.length - 1]

    return (
        <Panel
            title={panel.title}
            meta={
                coverage === null ? undefined : (
                    <span>
                        {coverage.word} · {String(points.length)} buckets
                    </span>
                )
            }
            description={`${panel.metric} · ${panel.aggregation} · ${
                panel.serviceId === null ? 'all services' : 'one service'
            }`}
            padded
        >
            {query.isError ? (
                <ReadError
                    what="this panel's series"
                    onRetry={() => {
                        void query.refetch()
                    }}
                />
            ) : query.data === undefined ? (
                <Skeleton className="h-40 w-full" />
            ) : last === undefined ? (
                <p className="text-muted-foreground py-6 text-center text-sm">
                    {coverage?.hint ??
                        'No stored data — this is unknown, not zero.'}
                </p>
            ) : panel.kind === 'line' ? (
                <MetricSeriesChart
                    title={panel.title}
                    points={points}
                    aggregation={panel.aggregation}
                    metric={panel.metric}
                />
            ) : panel.kind === 'stat' ? (
                <div className="space-y-1">
                    <p className="font-display text-3xl font-semibold tabular-nums">
                        {formatMetricValue(panel.metric, last.avg)}
                    </p>
                    <p className="text-muted-foreground text-sm">
                        Last bucket <Time value={last.at} /> · min{' '}
                        {formatMetricValue(panel.metric, last.min)} · max{' '}
                        {formatMetricValue(panel.metric, last.max)}
                    </p>
                    <p className="text-muted-foreground text-xs">
                        {coverage?.hint}
                    </p>
                </div>
            ) : (
                <PointsTable
                    title={panel.title}
                    metric={panel.metric}
                    points={points}
                />
            )}
        </Panel>
    )
}

interface PointRow {
    at: string
    avg: number
    min: number
    max: number
    samples: number
}

function PointsTable({
    title,
    metric,
    points,
}: {
    title: string
    metric: string
    points: readonly MetricSeriesPoint[]
}) {
    const rows: PointRow[] = [...points].reverse().slice(0, 100)
    const columns: DataTableColumn<PointRow>[] = [
        {
            id: 'at',
            header: 'Time',
            primary: true,
            cell: (row) => <Time value={row.at} />,
        },
        {
            id: 'avg',
            header: 'Avg',
            align: 'end',
            cell: (row) => formatMetricValue(metric, row.avg),
        },
        {
            id: 'min',
            header: 'Min',
            align: 'end',
            hideBelow: 'sm',
            cell: (row) => formatMetricValue(metric, row.min),
        },
        {
            id: 'max',
            header: 'Max',
            align: 'end',
            hideBelow: 'sm',
            cell: (row) => formatMetricValue(metric, row.max),
        },
        {
            id: 'samples',
            header: 'Samples',
            align: 'end',
            hideBelow: 'md',
            cell: (row) => String(row.samples),
        },
    ]

    return (
        <DataTable
            caption={`${title} points, newest first`}
            rows={rows}
            getRowId={(row) => row.at}
            columns={columns}
            maxHeight="20rem"
        />
    )
}
