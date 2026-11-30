'use client'

import { useServiceRoute } from '../_components/params'
import { useMemo, useState } from 'react'

import { MetricChart } from '@/components/charts/metric-chart'
import { useRestartReplica, useServiceMetrics } from '@/domains/service-runtime/hooks'
import {
    METRIC_RANGES,
    stats,
    type MetricsRange,
    type ReplicaRow,
} from '@/domains/service-runtime/metrics-mock'
import { PreviewBadge, PreviewNote } from '@/mocks/preview-note'

import {
    ConfirmDialog,
    DataTable,
    EmptyState,
    KeyValueList,
    Panel,
    ReadError,
    SegmentedControl,
    SkeletonCard,
    StatusMark,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { ServiceFrame } from '../_components/service-frame'

const pct = (value: number) => `${(Math.round(value * 10) / 10).toLocaleString('en-US')}%`
const mib = (value: number) => `${Math.round(value).toLocaleString('en-US')} MiB`
const kibps = (value: number) => `${Math.round(value).toLocaleString('en-US')} KiB/s`
const rps = (value: number) => `${(Math.round(value * 10) / 10).toLocaleString('en-US')} req/s`
const ms = (value: number) => `${Math.round(value).toLocaleString('en-US')} ms`

function MetricsView({ serviceId }: { serviceId: string }) {
    const [range, setRange] = useState<MetricsRange>('1h')
    const [restarting, setRestarting] = useState<ReplicaRow | null>(null)
    const query = useServiceMetrics(serviceId, range)
    const restart = useRestartReplica(serviceId)
    const data = query.data

    const limitLine = useMemo(
        () => (data ? data.memory.map(() => data.memoryLimitMiB) : []),
        [data]
    )

    const columns: DataTableColumn<ReplicaRow>[] = [
        {
            id: 'name',
            header: 'Instance',
            primary: true,
            cell: (row) => <span className="font-mono text-sm">{row.name}</span>,
        },
        { id: 'node', header: 'Node', cell: (row) => row.node },
        {
            id: 'state',
            header: 'State',
            cell: (row) =>
                row.state === 'running' ? (
                    <StatusMark tone="live" word="Running" />
                ) : (
                    <StatusMark tone="motion" word="Starting" />
                ),
        },
        {
            id: 'cpu',
            header: 'CPU',
            align: 'end',
            cell: (row) => <span className="tabular-nums">{pct(row.cpu)}</span>,
        },
        {
            id: 'mem',
            header: 'Memory',
            align: 'end',
            hideBelow: 'sm',
            cell: (row) => <span className="tabular-nums">{mib(row.memoryMiB)}</span>,
        },
        {
            id: 'restarts',
            header: 'Restarts',
            align: 'end',
            hideBelow: 'md',
            cell: (row) => <span className="tabular-nums">{row.restarts}</span>,
        },
        {
            id: 'started',
            header: 'Started',
            align: 'end',
            hideBelow: 'md',
            cell: (row) => <Time value={row.startedAt} />,
        },
    ]

    if (!data) {
        return query.isPending ? (
            <SkeletonCard lines={8} />
        ) : (
            <ReadError what="the metrics" onRetry={() => void query.refetch()} />
        )
    }

    const cpu = stats(data.cpu)
    const memory = stats(data.memory)
    const requests = stats(data.requests)
    const latency = stats(data.latencyP95)
    const netIn = stats(data.networkIn)
    const netOut = stats(data.networkOut)

    return (
        <>
            <div className="flex flex-wrap items-center justify-between gap-3">
                <SegmentedControl
                    aria-label="Time range"
                    value={range}
                    onValueChange={(next) => {
                        setRange(next as MetricsRange)
                    }}
                    options={METRIC_RANGES.map((entry) => ({
                        value: entry.value,
                        label: entry.value,
                    }))}
                />
                <span className="text-muted-foreground text-xs">
                    Showing the {data.rangeLabel}
                </span>
            </div>

            <Panel title="Summary" meta={`Over the ${data.rangeLabel}`} actions={<PreviewBadge />} padded>
                <KeyValueList
                    items={[
                        {
                            label: 'CPU',
                            value: `${pct(cpu.latest)} now, ${pct(cpu.average)} average, ${pct(cpu.peak)} peak`,
                        },
                        {
                            label: 'Memory',
                            value: `${mib(memory.latest)} of ${mib(data.memoryLimitMiB)}, ${mib(memory.peak)} peak`,
                        },
                        {
                            label: 'Traffic',
                            value: `${rps(requests.latest)} now, ${rps(requests.peak)} peak`,
                        },
                        {
                            label: 'Latency p95',
                            value: `${ms(latency.latest)} now, ${ms(latency.average)} average, ${ms(latency.peak)} worst`,
                        },
                        {
                            label: 'Network',
                            value: `${kibps(netIn.average)} in, ${kibps(netOut.average)} out on average`,
                        },
                    ]}
                />
            </Panel>

            <div className="grid gap-6 xl:grid-cols-2">
                <Panel title="CPU" padded>
                    <MetricChart
                        title={`CPU use, ${data.rangeLabel}`}
                        times={data.times}
                        series={[{ id: 'cpu', label: 'CPU', values: data.cpu, tone: 'live' }]}
                        format={pct}
                        max={100}
                    />
                </Panel>
                <Panel title="Memory" padded>
                    <MetricChart
                        title={`Memory, ${data.rangeLabel}`}
                        times={data.times}
                        series={[
                            { id: 'memory', label: 'Memory', values: data.memory, tone: 'live' },
                            { id: 'limit', label: 'Limit', values: limitLine, tone: 'fault' },
                        ]}
                        format={mib}
                        max={data.memoryLimitMiB}
                        filled={false}
                    />
                </Panel>
                <Panel title="Network" padded>
                    <MetricChart
                        title={`Network traffic, ${data.rangeLabel}`}
                        times={data.times}
                        series={[
                            { id: 'in', label: 'In', values: data.networkIn, tone: 'live' },
                            { id: 'out', label: 'Out', values: data.networkOut, tone: 'idle' },
                        ]}
                        format={kibps}
                        filled={false}
                    />
                </Panel>
                <Panel title="Requests" padded>
                    <MetricChart
                        title={`Request rate, ${data.rangeLabel}`}
                        times={data.times}
                        series={[{ id: 'rps', label: 'Requests', values: data.requests, tone: 'live' }]}
                        format={rps}
                    />
                </Panel>
                <Panel title="Latency" description="95th percentile response time." padded className="xl:col-span-2">
                    <MetricChart
                        title={`Latency p95, ${data.rangeLabel}`}
                        times={data.times}
                        series={[{ id: 'p95', label: 'p95', values: data.latencyP95, tone: 'live' }]}
                        format={ms}
                    />
                </Panel>
            </div>

            <Panel title="Replicas" meta={String(data.replicas.length)}>
                <DataTable
                    caption="Replicas"
                    rows={data.replicas}
                    getRowId={(row) => row.id}
                    columns={columns}
                    maxHeight="none"
                    empty={
                        <EmptyState
                            title="No replica is running"
                            hint="Resume the service or deploy it to start an instance."
                        />
                    }
                    rowActions={(row) => [
                        {
                            label: 'Restart replica',
                            tone: 'danger',
                            onSelect: () => {
                                setRestarting(row)
                            },
                        },
                    ]}
                    rowActionsLabel={(row) => `Actions for replica ${row.name}`}
                />
            </Panel>

            <ConfirmDialog
                open={restarting !== null}
                onOpenChange={(open) => {
                    if (!open) setRestarting(null)
                }}
                title={`Restart replica ${restarting?.name ?? ''}?`}
                consequence="The instance stops and starts again. Requests it was serving move to the other replicas meanwhile."
                confirmLabel="Restart replica"
                pending={restart.pending}
                onConfirm={() =>
                    restarting
                        ? restart.mutateAsync({ replicaId: restarting.id, name: restarting.name })
                        : undefined
                }
            />
        </>
    )
}

export default function ServiceMetricsPage() {
    const { serviceId } = useServiceRoute()
    return (
        <ServiceFrame>
            {() => (
                <>
                    <PreviewNote what="The metrics and replicas" />
                    <MetricsView serviceId={serviceId} />
                </>
            )}
        </ServiceFrame>
    )
}
