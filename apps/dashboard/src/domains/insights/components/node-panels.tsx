'use client'

import type { FleetNode, FleetNodeDetail } from '@deployer/bff-contracts'
import {
    DataTable,
    EmptyState,
    NotChecked,
    Panel,
    StatusMark,
} from '@deployer/ui/dashboard'

import { MetricChart } from '@/components/charts/metric-chart'

import { nodeUsage, placementRows, type PlacementRow } from '../model'

import { Gauge } from './resources-panel'

const percent = (value: number) => `${String(Math.round(value))}%`

/**
 * One node's current CPU and memory, and the samples it recorded in the last hour when the
 * runtime has them. No series is generated: a node without samples says so.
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
    const metricsUnread = detail.notChecked.includes('metrics')

    return (
        <Panel
            title="Resources"
            description={
                hasRecorded
                    ? 'CPU and memory are recorded readings: the latest sample and the last hour.'
                    : 'CPU and memory are the latest reading the node reported.'
            }
            padded
        >
            <div className="space-y-5">
                <div className="space-y-2">
                    <Gauge label="CPU" value={usage.cpu} />
                    <Gauge label="Memory" value={usage.memory} />
                </div>
                {metricsUnread ? (
                    <NotChecked sources={['the usage history']} />
                ) : hasRecorded ? (
                    <MetricChart
                        title={`${node.name} use, last hour`}
                        times={recorded.map((point) => point.at)}
                        format={percent}
                        max={100}
                        series={[
                            {
                                id: 'cpu',
                                label: 'CPU',
                                values: recorded.map(
                                    (point) => (point.cpuUsage ?? 0) * 100
                                ),
                                tone: 'live',
                            },
                            {
                                id: 'memory',
                                label: 'Memory',
                                values: recorded.map(
                                    (point) => (point.memoryUsage ?? 0) * 100
                                ),
                                tone: 'idle',
                            },
                        ]}
                    />
                ) : (
                    <p className="border-border text-muted-foreground rounded-lg border border-dashed px-3 py-2 text-sm">
                        Not enough samples were recorded in the last hour to
                        chart a history.
                    </p>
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
                {
                    id: 'service',
                    header: 'Service',
                    primary: true,
                    cell: (row) => row.service,
                },
                {
                    id: 'replicas',
                    header: 'Replicas here',
                    align: 'end',
                    cell: (row) =>
                        `${String(row.running)} of ${String(row.tasks)} running`,
                },
                {
                    id: 'state',
                    header: 'State',
                    cell: (row) =>
                        row.failing > 0 ? (
                            <StatusMark
                                tone="fault"
                                word={`${String(row.failing)} failing`}
                            />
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
                unread ? (
                    <NotChecked
                        sources={['the tasks on this node']}
                        onRetry={onRetry}
                    />
                ) : undefined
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
