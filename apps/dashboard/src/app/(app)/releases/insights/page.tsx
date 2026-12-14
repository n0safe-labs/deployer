'use client'

import type { ReleaseInsights } from '@deployer/bff-contracts'
import {
    Button,
    DataTable,
    Duration,
    EmptyState,
    Grid,
    Num,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    SegmentedControl,
    Select,
    SkeletonCard,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { ReleaseWindowChart } from '@/domains/releases/components/release-window-chart'
import { ReleasesTabs } from '@/domains/releases/components/releases-tabs'
import {
    useExportReleaseInsights,
    useReleaseInsights,
} from '@/domains/releases/hooks'
import {
    changeSentence,
    eventKindWords,
    foldBreakdown,
    GROUPING_OPTIONS,
    GROUPING_VALUES,
    groupingLabel,
    groupingWords,
    outcomeWords,
    percentLabel,
    RANGE_OPTIONS,
    RANGE_VALUES,
    rangeWords,
} from '@/domains/releases/models'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'

import type { ReactNode } from 'react'

const VIEW = {
    range: param.oneOf(RANGE_VALUES, '7d'),
    groupBy: param.oneOf(GROUPING_VALUES, 'service'),
}

type Bucket = ReleaseInsights['series'][number]
type Breakdown = ReleaseInsights['breakdown'][number]
type Event = ReleaseInsights['events'][number]
type Reason = ReleaseInsights['failureReasons'][number]

function Stat({
    label,
    value,
    note,
}: {
    label: string
    value: ReactNode
    note: string
}) {
    return (
        <Panel padded>
            <p className="text-muted-foreground text-sm">{label}</p>
            <p className="mt-1 text-3xl font-semibold">{value}</p>
            <p className="text-muted-foreground mt-1 text-sm">{note}</p>
        </Panel>
    )
}

export default function InsightsPage() {
    const { state, set } = useUrlState(VIEW)
    const query = useReleaseInsights({
        range: state.range,
        groupBy: state.groupBy,
    })
    const exportCsv = useExportReleaseInsights()
    const data = query.data
    const retry = () => void query.refetch()

    const header = (
        <>
            <PageHeader
                title="Insights"
                description="How often deployments ran, how many held, and why the others did not."
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <Select
                            aria-label="Group by"
                            value={state.groupBy}
                            onValueChange={(groupBy) => {
                                set({
                                    groupBy:
                                        groupBy as (typeof GROUPING_VALUES)[number],
                                })
                            }}
                            options={GROUPING_OPTIONS}
                        />
                        <SegmentedControl
                            aria-label="Time range"
                            value={state.range}
                            onValueChange={(range) => {
                                set({
                                    range: range as (typeof RANGE_VALUES)[number],
                                })
                            }}
                            options={RANGE_OPTIONS}
                        />
                        <Button
                            loading={exportCsv.pending}
                            onClick={() => {
                                exportCsv.mutate({ range: state.range })
                            }}
                        >
                            Export CSV
                        </Button>
                    </div>
                }
            />
            <ReleasesTabs />
        </>
    )

    if (query.isPending) {
        return (
            <PageFrame>
                {header}
                <Grid cols={3}>
                    <SkeletonCard lines={3} />
                    <SkeletonCard lines={3} />
                    <SkeletonCard lines={3} />
                </Grid>
                <SkeletonCard lines={6} />
            </PageFrame>
        )
    }

    if (data === undefined) {
        return (
            <PageFrame>
                {header}
                <ReadError what="the deployment insights" onRetry={retry} />
            </PageFrame>
        )
    }

    // Identity answered without numbers: say so, and do not draw zeros in their place.
    if (data.totals === null) {
        return (
            <PageFrame>
                {header}
                <Panel title="Insights">
                    <EmptyState
                        title="Deployment insights are not checked"
                        hint="The analytics source did not answer, or it has no data connected. Nothing below would be true, so nothing is drawn."
                    />
                </Panel>
            </PageFrame>
        )
    }

    const totals = data.totals
    const previous = data.previous
    const rate = percentLabel(totals.successRate)
    const previousRate =
        previous === null ? null : percentLabel(previous.successRate)

    const bucketColumns: DataTableColumn<Bucket>[] = [
        {
            id: 'at',
            header: data.granularity === 'hour' ? 'Hour' : 'Day',
            primary: true,
            cell: (row) => <Time value={row.at} mode="absolute" />,
        },
        {
            id: 'releases',
            header: 'Deployments',
            align: 'end',
            cell: (row) => <Num value={row.releases} />,
        },
        {
            id: 'rollbacks',
            header: 'Rollbacks',
            align: 'end',
            hideBelow: 'sm',
            cell: (row) => <Num value={row.rollbacks} />,
        },
    ]

    const breakdownColumns: DataTableColumn<Breakdown>[] = [
        {
            id: 'label',
            header: groupingLabel(data.grouping),
            primary: true,
            cell: (row) => row.label,
        },
        {
            id: 'releases',
            header: 'Deployments',
            align: 'end',
            cell: (row) => <Num value={row.releases} />,
        },
        {
            id: 'rollbacks',
            header: 'Rollbacks',
            align: 'end',
            cell: (row) => <Num value={row.rollbacks} />,
        },
    ]

    const eventColumns: DataTableColumn<Event>[] = [
        {
            id: 'at',
            header: 'Time',
            primary: true,
            cell: (row) => <Time value={row.at} mode="absolute" />,
        },
        {
            id: 'kind',
            header: 'Kind',
            cell: (row) => eventKindWords(row.kind),
        },
        {
            id: 'service',
            header: 'Service',
            hideBelow: 'sm',
            cell: (row) => row.label,
        },
        {
            id: 'outcome',
            header: 'Outcome',
            align: 'end',
            cell: (row) => outcomeWords(row.outcome),
        },
    ]

    const reasonColumns: DataTableColumn<Reason>[] = [
        {
            id: 'reason',
            header: 'Reason',
            primary: true,
            cell: (row) => row.reason,
        },
        {
            id: 'count',
            header: 'Deployments',
            align: 'end',
            cell: (row) => <Num value={row.count} />,
        },
    ]

    const eventsChecked = !data.notChecked.includes('events')

    return (
        <PageFrame>
            {header}

            <Grid cols={3}>
                <Stat
                    label={`Deployments in ${rangeWords(data.range)}`}
                    value={<Num value={totals.releases} />}
                    note={changeSentence(
                        totals.releases,
                        previous === null ? null : previous.releases,
                        data.range
                    )}
                />
                <Stat
                    label="Success rate"
                    value={totals.releases === 0 ? '—' : (rate ?? '—')}
                    note={
                        totals.releases === 0
                            ? 'No deployment was created in this window.'
                            : rate === null
                              ? 'The analytics source did not report a success rate for this window.'
                              : `Share of all ${String(totals.releases)} deployments created in the window that succeeded, including runs still in flight.${previousRate === null ? '' : ` ${previousRate} in the previous ${rangeWords(data.range)}.`}`
                    }
                />
                <Stat
                    label="Rollbacks"
                    value={<Num value={totals.rollbacks} />}
                    note={changeSentence(
                        totals.rollbacks,
                        previous === null ? null : previous.rollbacks,
                        data.range
                    )}
                />
            </Grid>

            <Panel title="Deployments and rollbacks over time" padded>
                <div className="space-y-3">
                    <ReleaseWindowChart
                        title={`Deployments and rollbacks per ${data.granularity}`}
                        buckets={data.series}
                        events={data.events}
                        eventsChecked={eventsChecked}
                        eventsTruncated={data.eventsTruncated}
                    />
                    <p className="text-muted-foreground text-sm">
                        {totals.averageDurationMs === null ? (
                            'No successful deployment had a recorded duration.'
                        ) : (
                            <>
                                A successful deployment took about{' '}
                                <Duration ms={totals.averageDurationMs} /> on
                                average.
                            </>
                        )}
                    </p>
                    <p className="text-muted-foreground text-sm">
                        Per-bucket success is not shown: the analytics source
                        reports one window-wide rate, not per-bucket counts.
                    </p>
                </div>
            </Panel>

            <DataTable
                caption="Deployments and rollbacks"
                rows={data.events.slice(0, 20)}
                getRowId={(row) => row.id}
                columns={eventColumns}
                maxHeight="420px"
                empty={
                    <EmptyState
                        title={
                            eventsChecked
                                ? 'No deployments or rollbacks'
                                : 'Events are not checked'
                        }
                        hint={
                            eventsChecked
                                ? 'Nothing deployed or rolled back in this range.'
                                : 'The runtime did not answer, so there are no events to list — unknown, not none.'
                        }
                    />
                }
            />
            {data.events.length > 20 ? (
                <p className="text-muted-foreground text-sm">
                    Showing the newest 20 of {String(data.events.length)}{' '}
                    events; the lane above places every event it was given.
                </p>
            ) : null}

            <div className="grid items-start gap-6 xl:grid-cols-2">
                <DataTable
                    caption={`Deployments by ${groupingWords(data.grouping)}`}
                    rows={foldBreakdown(data.breakdown)}
                    getRowId={(row) => row.key}
                    columns={breakdownColumns}
                    maxHeight="none"
                    empty={
                        <EmptyState
                            title="No deployments in this window"
                            hint="Widen the time range to see the breakdown."
                        />
                    }
                />
                <DataTable
                    caption="Why deployments failed"
                    rows={data.failureReasons}
                    getRowId={(row) => row.reason}
                    columns={reasonColumns}
                    maxHeight="none"
                    empty={
                        <EmptyState
                            title="No failures in this window"
                            hint="Every deployment that finished in this window held."
                        />
                    }
                />
            </div>

            <DataTable
                caption={`Deployments per ${data.granularity}`}
                rows={[...data.series].reverse()}
                getRowId={(row) => row.at}
                columns={bucketColumns}
                maxHeight="360px"
                empty={
                    <EmptyState
                        title="No data in this window"
                        hint="Widen the time range to see more."
                    />
                }
            />
        </PageFrame>
    )
}
