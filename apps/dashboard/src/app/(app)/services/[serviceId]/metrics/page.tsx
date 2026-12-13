'use client'

import { useMemo } from 'react'

import type {
    ServiceObservabilityContainerMetrics,
    ServiceObservabilitySample,
} from '@deployer/bff-contracts'
import {
    Button,
    DataTable,
    EmptyState,
    InlineAlert,
    KeyValueList,
    Panel,
    ReadError,
    SkeletonCard,
    StatusMark,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { MetricChart } from '@/components/charts/metric-chart'
import {
    latestSamplesByContainer,
    useServiceMetrics,
} from '@/domains/service-config/hooks/observability-hooks'

import { useServiceRoute } from '../_components/params'
import { ServiceFrame } from '../_components/service-frame'

const pct = (value: number) =>
    `${(Math.round(value * 10) / 10).toLocaleString('en-US')}%`
const kib = (value: number) =>
    `${Math.round(value).toLocaleString('en-US')} KiB`

type ContainerRow = ServiceObservabilityContainerMetrics & {
    live: ServiceObservabilitySample | null
}

function statusMark(status: ContainerRow['status']) {
    if (status === 'running') return <StatusMark tone="live" word="Running" />
    if (status === 'paused') return <StatusMark tone="idle" word="Paused" />
    if (status === 'restarting')
        return <StatusMark tone="motion" word="Restarting" />
    if (status === 'exited' || status === 'dead')
        return (
            <StatusMark
                tone="fault"
                word={status === 'exited' ? 'Exited' : 'Dead'}
            />
        )
    return <StatusMark tone="idle" word="Created" />
}

function MetricsView({ serviceId }: { serviceId: string }) {
    const metrics = useServiceMetrics(serviceId)
    const snapshot = metrics.snapshot

    const latestByContainer = useMemo(
        () => latestSamplesByContainer(metrics.samples),
        [metrics.samples]
    )

    const rows = useMemo<ContainerRow[]>(
        () =>
            (snapshot?.containers ?? []).map((container) => ({
                ...container,
                live: latestByContainer.get(container.id) ?? container.sample,
            })),
        [snapshot, latestByContainer]
    )

    const columns: DataTableColumn<ContainerRow>[] = [
        {
            id: 'name',
            header: 'Container',
            primary: true,
            cell: (row) => (
                <span className="font-mono text-sm">{row.name}</span>
            ),
        },
        {
            id: 'state',
            header: 'State',
            cell: (row) => statusMark(row.status),
        },
        {
            id: 'cpu',
            header: 'CPU',
            align: 'end',
            cell: (row) => (
                <span className="tabular-nums">
                    {row.live === null ? '—' : pct(row.live.cpu)}
                </span>
            ),
        },
        {
            id: 'mem',
            header: 'Memory',
            align: 'end',
            hideBelow: 'sm',
            cell: (row) => (
                <span className="tabular-nums">
                    {row.live === null ? '—' : pct(row.live.memory)}
                </span>
            ),
        },
        {
            id: 'restarts',
            header: 'Restarts',
            align: 'end',
            hideBelow: 'md',
            cell: (row) => (
                <span className="tabular-nums">{row.restartCount}</span>
            ),
        },
        {
            id: 'started',
            header: 'Started',
            align: 'end',
            hideBelow: 'md',
            cell: (row) =>
                row.startedAt === null ? (
                    <span className="text-muted-foreground">—</span>
                ) : (
                    <Time value={row.startedAt} />
                ),
        },
    ]

    if (snapshot === undefined) {
        return metrics.loading ? (
            <SkeletonCard lines={8} />
        ) : (
            <ReadError
                what="the live container metrics"
                onRetry={metrics.refetch}
            />
        )
    }

    const history = metrics.history
    const lastIndex = history.times.length - 1
    const live =
        lastIndex >= 0
            ? {
                  at: history.times[lastIndex] ?? '',
                  cpu: history.cpu[lastIndex] ?? 0,
                  memory: history.memory[lastIndex] ?? 0,
                  networkRxKb: history.networkIn[lastIndex] ?? 0,
                  networkTxKb: history.networkOut[lastIndex] ?? 0,
                  ioReadKb: history.ioRead[lastIndex] ?? 0,
                  ioWriteKb: history.ioWrite[lastIndex] ?? 0,
              }
            : null
    const aggregate = live ?? snapshot.aggregate
    const unavailable = [...snapshot.notChecked, ...snapshot.denied]

    return (
        <>
            <InlineAlert tone="info" title="A live sample, not a time range">
                This view samples the live stream only while it is open: roughly
                2–8 minutes depending on replica count, and nothing before it is
                stored. No per-service metric history is kept yet, so this is a
                live sample rather than a persisted range.
            </InlineAlert>

            <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-muted-foreground text-xs">
                    Live window since this view opened. Samples before that are
                    not stored.
                    {unavailable.length > 0
                        ? ` Not read: ${unavailable.join(', ')}.`
                        : ''}
                </p>
                <div className="flex items-center gap-2">
                    {metrics.streaming ? (
                        <StatusMark tone="live" word="Streaming" />
                    ) : (
                        <StatusMark tone="idle" word="Not streaming" />
                    )}
                    <Button onClick={metrics.refetch}>Refresh</Button>
                </div>
            </div>

            {metrics.error !== null ? (
                <p className="text-fault text-sm" role="alert">
                    The live stream stopped: {metrics.error}
                </p>
            ) : null}

            <Panel
                title="Latest sample"
                meta="Snapshot, not a time range"
                actions={
                    <span className="text-muted-foreground text-xs">
                        One point in time
                    </span>
                }
                padded
            >
                <KeyValueList
                    items={[
                        {
                            label: 'CPU',
                            value:
                                aggregate === null
                                    ? 'No sample yet'
                                    : `${pct(aggregate.cpu)} across ${String(rows.length)} container${rows.length === 1 ? '' : 's'}`,
                        },
                        {
                            label: 'Memory',
                            value:
                                aggregate === null
                                    ? 'No sample yet'
                                    : `${pct(aggregate.memory)} average share of each container's limit`,
                        },
                        {
                            label: 'Network (cumulative)',
                            value:
                                aggregate === null
                                    ? 'No sample yet'
                                    : `${kib(aggregate.networkRxKb)} received and ${kib(aggregate.networkTxKb)} sent since container start`,
                        },
                        {
                            label: 'Block IO (cumulative)',
                            value:
                                aggregate === null
                                    ? 'No sample yet'
                                    : `${kib(aggregate.ioReadKb)} read and ${kib(aggregate.ioWriteKb)} written since container start`,
                        },
                    ]}
                />
            </Panel>

            <div className="grid gap-6 xl:grid-cols-2">
                <Panel title="CPU" padded>
                    <MetricChart
                        title="CPU use since this view opened"
                        times={history.times}
                        series={[
                            {
                                id: 'cpu',
                                label: 'CPU',
                                values: history.cpu,
                                tone: 'live',
                            },
                        ]}
                        format={pct}
                    />
                </Panel>
                <Panel title="Memory" padded>
                    <MetricChart
                        title="Memory share since this view opened"
                        times={history.times}
                        series={[
                            {
                                id: 'memory',
                                label: 'Memory',
                                values: history.memory,
                                tone: 'live',
                            },
                        ]}
                        format={pct}
                        max={100}
                        filled={false}
                    />
                </Panel>
                <Panel title="Network" padded>
                    <MetricChart
                        title="Network received and sent since container start"
                        times={history.times}
                        series={[
                            {
                                id: 'in',
                                label: 'Received',
                                values: history.networkIn,
                                tone: 'live',
                            },
                            {
                                id: 'out',
                                label: 'Sent',
                                values: history.networkOut,
                                tone: 'idle',
                            },
                        ]}
                        format={kib}
                        filled={false}
                    />
                </Panel>
                <Panel title="Block IO" padded>
                    <MetricChart
                        title="Block IO read and written since container start"
                        times={history.times}
                        series={[
                            {
                                id: 'read',
                                label: 'Read',
                                values: history.ioRead,
                                tone: 'live',
                            },
                            {
                                id: 'write',
                                label: 'Written',
                                values: history.ioWrite,
                                tone: 'idle',
                            },
                        ]}
                        format={kib}
                        filled={false}
                    />
                </Panel>
            </div>

            <Panel title="Containers" meta={String(rows.length)}>
                <DataTable
                    caption="Containers of this service"
                    rows={rows}
                    getRowId={(row) => row.id}
                    columns={columns}
                    maxHeight="none"
                    empty={
                        <EmptyState
                            title="No container is known for this service"
                            hint="Deploy the service, or check that it is running on this node."
                        />
                    }
                />
            </Panel>
        </>
    )
}

export default function ServiceMetricsPage() {
    const { serviceId } = useServiceRoute()
    return (
        <ServiceFrame>
            {() => <MetricsView serviceId={serviceId} />}
        </ServiceFrame>
    )
}
