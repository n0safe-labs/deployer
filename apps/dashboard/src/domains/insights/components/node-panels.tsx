'use client'

import { MetricChart } from '@/components/charts/metric-chart'
import { PreviewBadge } from '@/mocks/preview-note'

import { useResourceHistory } from '../hooks'
import { nodeUsage, placementRows, type PlacementRow } from '../model'

import { Gauge } from './resources-panel'

import {
    DataTable,
    EmptyState,
    NotChecked,
    Panel,
    Skeleton,
    StatusMark,
} from '@deployer/ui/dashboard'

import type { FleetNode, FleetNodeDetail } from '@deployer/bff-contracts'

const percent = (value: number) => `${String(Math.round(value))}%`

/**
 * One node's gauges and last-hour history. CPU and memory are the node's own readings, and the
 * chart uses the recorded samples when there are some; with none it falls back to a sample
 * series, which the panel says. Disk is sample data until a procedure reports it.
 */
export function NodeResourcesPanel({
    node,
    detail,
}: {
    node: FleetNode
    detail: FleetNodeDetail
}) {
    const usage = nodeUsage(node)
    const recorded = detail.metrics.filter(
        (point) => point.cpuUsage !== null && point.memoryUsage !== null
    )
    const hasRecorded = recorded.length >= 2
    const sample = useResourceHistory(`node:${node.id}`, { cpu: usage.cpu, memory: usage.memory })

    const chart = hasRecorded
        ? {
              times: recorded.map((point) => point.at),
              cpu: recorded.map((point) => (point.cpuUsage ?? 0) * 100),
              memory: recorded.map((point) => (point.memoryUsage ?? 0) * 100),
          }
        : sample.data
    const metricsUnread = detail.notChecked.includes('metrics')

    return (
        <Panel
            title="Resources"
            meta={<PreviewBadge />}
            description={
                hasRecorded
                    ? 'CPU and memory are recorded readings. Disk is sample data.'
                    : 'CPU and memory history is sample data until this node records usage. Disk is sample data.'
            }
            padded
        >
            <div className="space-y-5">
                <div className="space-y-2">
                    <Gauge label="CPU" value={usage.cpu} />
                    <Gauge label="Memory" value={usage.memory} />
                    <Gauge label="Disk" value={usage.disk} sample />
                </div>
                {metricsUnread && !hasRecorded ? (
                    <NotChecked sources={['the usage history']} />
                ) : null}
                {chart === undefined ? (
                    <Skeleton className="h-44 w-full" />
                ) : (
                    <MetricChart
                        title={`${node.name} use, last hour`}
                        times={chart.times}
                        format={percent}
                        max={100}
                        series={[
                            { id: 'cpu', label: 'CPU', values: chart.cpu, tone: 'live' },
                            { id: 'memory', label: 'Memory', values: chart.memory, tone: 'idle' },
                        ]}
                    />
                )}
            </div>
        </Panel>
    )
}

/**
 * Which services run on this node, from its tasks: replicas, how many are running, the image.
 * Real data; a service with a failing task says so in a word.
 */
export function PlacementPanel({
    tasks,
    unread,
    onRetry,
}: {
    tasks: FleetNodeDetail['tasks']
    unread: boolean
    onRetry: () => void
}) {
    const rows = placementRows(tasks)
    return (
        <DataTable<PlacementRow>
            caption="Placement on this node"
            rows={rows}
            getRowId={(row) => row.service}
            columns={[
                { id: 'service', header: 'Service', primary: true, cell: (row) => row.service },
                {
                    id: 'replicas',
                    header: 'Replicas here',
                    align: 'end',
                    cell: (row) => `${String(row.running)} of ${String(row.tasks)} running`,
                },
                {
                    id: 'state',
                    header: 'State',
                    cell: (row) =>
                        row.failing > 0 ? (
                            <StatusMark tone="fault" word={`${String(row.failing)} failing`} />
                        ) : row.running === row.tasks ? (
                            <StatusMark tone="live" word="Running" />
                        ) : row.running === 0 ? (
                            <StatusMark tone="idle" word="Not running" />
                        ) : (
                            <StatusMark tone="motion" word="Starting" />
                        ),
                },
                {
                    id: 'image',
                    header: 'Image',
                    hideBelow: 'md',
                    cell: (row) => (
                        <span className="font-mono text-xs">
                            {row.images.length === 1
                                ? row.images[0]
                                : `${String(row.images.length)} images`}
                        </span>
                    ),
                },
            ]}
            notChecked={
                unread ? <NotChecked sources={['the tasks on this node']} onRetry={onRetry} /> : undefined
            }
            empty={
                <EmptyState
                    title="No service is placed here"
                    hint="Services the scheduler puts on this node are grouped here, with how many replicas run."
                />
            }
        />
    )
}
