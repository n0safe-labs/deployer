'use client'

import type { FleetNode } from '@deployer/bff-contracts'
import {
    EmptyState,
    NotChecked,
    Panel,
    ProgressBar,
    ReadError,
    SkeletonCard,
} from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'
import { FleetNodesNodeId } from '@/routes'

import { gaugeTone, nodeUsage } from '../model'

/** One gauge: a label, a bar, and the number as text. Unknown is a word, never an empty bar. */
export function Gauge({
    label,
    value,
}: {
    label: string
    value: number | null
}) {
    return (
        <div className="grid grid-cols-[72px_minmax(0,1fr)] items-center gap-3 text-sm">
            <span className="text-muted-foreground">{label}</span>
            {value === null ? (
                <span className="text-muted-foreground">No sample</span>
            ) : (
                <ProgressBar
                    value={value}
                    label={label}
                    tone={gaugeTone(value)}
                    showValue
                />
            )}
        </div>
    )
}

/** CPU and memory of one node, as two gauges, from the node's latest reading. */
export function NodeGauges({ node }: { node: FleetNode }) {
    const usage = nodeUsage(node)
    return (
        <div className="space-y-2">
            <Gauge label="CPU" value={usage.cpu} />
            <Gauge label="Memory" value={usage.memory} />
        </div>
    )
}

/**
 * The fleet's resources: one capacity row per node with its live CPU and memory reading.
 * `limit` keeps the Board's copy short.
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
    const measurable = nodes.filter(
        (node) => !node.revoked && node.presence !== 'offline'
    )
    const shown = limit === undefined ? measurable : measurable.slice(0, limit)

    return (
        <Panel
            title="Resources"
            description="The latest reading each measurable node reported."
            padded
            actions={
                seeAll === undefined ? undefined : (
                    <AppLink
                        href={seeAll}
                        className="text-primary text-sm font-medium hover:underline"
                    >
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
                    hint="Once a machine joins the fleet, its CPU and memory show here."
                />
            ) : (
                <div className="space-y-5">
                    <p className="border-border text-muted-foreground rounded-lg border border-dashed px-3 py-2 text-sm">
                        Usage history is not stored for the fleet. These are
                        current readings; open a node to see its recorded
                        history.
                    </p>
                    {shown.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            Every node is offline or removed, so there is
                            nothing to measure.
                        </p>
                    ) : (
                        <ul className="divide-border divide-y">
                            {shown.map((node) => (
                                <li
                                    key={node.id}
                                    className="space-y-2 py-3 first:pt-0 last:pb-0"
                                >
                                    <AppLink
                                        href={FleetNodesNodeId({
                                            nodeId: node.id,
                                        })}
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
    return sources.length === 0 ? null : (
        <NotChecked sources={[...sources]} onRetry={onRetry} />
    )
}
