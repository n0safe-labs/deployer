'use client'

import { MetricChart } from '@/components/charts/metric-chart'
import { AppLink } from '@/lib/app-link'
import { PreviewBadge } from '@/mocks/preview-note'

import { useResourceHistory } from '../hooks'
import { gaugeTone, meanPercent, nodeUsage } from '../model'

import {
    EmptyState,
    NotChecked,
    Panel,
    ProgressBar,
    ReadError,
    SkeletonCard,
    Skeleton,
} from '@deployer/ui/dashboard'

import type { FleetNode } from '@deployer/bff-contracts'

const percent = (value: number) => `${String(Math.round(value))}%`

/** One gauge: a label, a bar, and the number as text. Unknown is a word, never an empty bar. */
export function Gauge({
    label,
    value,
    sample = false,
}: {
    label: string
    value: number | null
    /** True when the reading is sample data (disk). */
    sample?: boolean
}) {
    return (
        <div className="grid grid-cols-[72px_minmax(0,1fr)] items-center gap-3 text-sm">
            <span className="text-muted-foreground">
                {label}
                {sample ? <span className="sr-only"> (sample)</span> : null}
            </span>
            {value === null ? (
                <span className="text-muted-foreground">No sample</span>
            ) : (
                <ProgressBar
                    value={value}
                    label={`${label}${sample ? ' (sample)' : ''}`}
                    tone={gaugeTone(value)}
                    showValue
                />
            )}
        </div>
    )
}

/** CPU, memory and disk of one node, as three gauges. CPU and memory are live; disk is sample. */
export function NodeGauges({ node }: { node: FleetNode }) {
    const usage = nodeUsage(node)
    return (
        <div className="space-y-2">
            <Gauge label="CPU" value={usage.cpu} />
            <Gauge label="Memory" value={usage.memory} />
            <Gauge label="Disk" value={usage.disk} sample />
        </div>
    )
}

/**
 * The fleet's resources: the last hour of CPU and memory for the fleet as a whole (sample, it
 * anchors on the live mean), and one capacity row per node with live CPU and memory and a sample
 * disk reading. `limit` keeps the Board's copy short.
 */
export function ResourcesPanel({
    nodes,
    loading,
    unread,
    onRetry,
    limit,
    seeAll,
}: {
    nodes: readonly FleetNode[]
    loading: boolean
    unread: boolean
    onRetry: () => void
    limit?: number
    /** Where the full list lives, when `limit` hides some nodes. */
    seeAll?: string
}) {
    const measurable = nodes.filter((node) => !node.revoked && node.presence !== 'offline')
    const cpu = meanPercent(measurable.map((node) => node.cpuUsage))
    const memory = meanPercent(measurable.map((node) => node.memoryUsage))
    const history = useResourceHistory('fleet', {
        cpu,
        memory,
    })
    const shown = limit === undefined ? measurable : measurable.slice(0, limit)

    return (
        <Panel
            title="Resources"
            meta={<PreviewBadge />}
            description="Bars are live readings, except disk. The last-hour chart and disk are sample data."
            padded
            actions={
                seeAll === undefined ? undefined : (
                    <AppLink href={seeAll} className="text-primary text-sm font-medium hover:underline">
                        All nodes
                    </AppLink>
                )
            }
        >
            {loading ? (
                <SkeletonCard lines={5} />
            ) : unread ? (
                <ReadError what="the fleet" onRetry={onRetry} />
            ) : nodes.length === 0 ? (
                <EmptyState
                    title="No node has joined yet"
                    hint="Once a machine joins the fleet, its CPU, memory and disk show here."
                />
            ) : (
                <div className="space-y-5">
                    {history.data === undefined ? (
                        <Skeleton className="h-44 w-full" />
                    ) : (
                        <MetricChart
                            title="Fleet use, last hour"
                            times={history.data.times}
                            format={percent}
                            max={100}
                            series={[
                                { id: 'cpu', label: 'CPU', values: history.data.cpu, tone: 'live' },
                                { id: 'memory', label: 'Memory', values: history.data.memory, tone: 'idle' },
                            ]}
                        />
                    )}
                    {shown.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            Every node is offline or removed, so there is nothing to measure.
                        </p>
                    ) : (
                        <ul className="divide-border divide-y">
                            {shown.map((node) => (
                                <li key={node.id} className="space-y-2 py-3 first:pt-0 last:pb-0">
                                    <AppLink
                                        href={`/fleet/nodes/${node.id}`}
                                        className="text-sm font-medium hover:underline"
                                    >
                                        {node.name}
                                    </AppLink>
                                    <NodeGauges node={node} />
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            )}
        </Panel>
    )
}

/** Names the fleet sources that did not answer, for a panel that shows them. */
export function ResourcesNotChecked({
    sources,
    onRetry,
}: {
    sources: readonly string[]
    onRetry: () => void
}) {
    return sources.length === 0 ? null : <NotChecked sources={[...sources]} onRetry={onRetry} />
}
