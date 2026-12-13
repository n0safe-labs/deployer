'use client'

import type { ReleaseInsights } from '@deployer/bff-contracts'
import {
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
    SkeletonCard,
    Sparkline,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { ReleasesTabs } from '@/domains/releases/components/releases-tabs'
import { useReleaseInsights } from '@/domains/releases/hooks'
import {
    changeSentence,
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
}

type Bucket = ReleaseInsights['series'][number]
type Service = ReleaseInsights['byService'][number]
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
    const query = useReleaseInsights(state.range)
    const data = query.data
    const retry = () => void query.refetch()

    const header = (
        <>
            <PageHeader
                title="Insights"
                description="How often deployments ran, how many held, and why the others did not."
                actions={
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

    const serviceColumns: DataTableColumn<Service>[] = [
        {
            id: 'label',
            header: 'Service',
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

    const sparkValues = data.series.map((bucket) => bucket.releases)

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

            <Panel title="Deployments over time" padded>
                <div className="space-y-3">
                    <Sparkline
                        values={sparkValues}
                        label={`Deployments per ${data.granularity} over ${rangeWords(data.range)}, from ${String(Math.min(...sparkValues, 0))} to ${String(Math.max(...sparkValues, 0))}`}
                        width={640}
                        height={64}
                        tone="idle"
                        area
                        className="w-full"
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
                        Per-day success is not shown: the analytics source
                        reports one window-wide rate, not per-day counts.
                    </p>
                </div>
            </Panel>

            <div className="grid items-start gap-6 xl:grid-cols-2">
                <DataTable
                    caption="Deployments by service"
                    rows={data.byService}
                    getRowId={(row) => row.label}
                    columns={serviceColumns}
                    maxHeight="none"
                    empty={
                        <EmptyState
                            title="No deployments in this window"
                            hint="Widen the time range to see which services deployed."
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
