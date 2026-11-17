'use client'

import { ArrowRight, Server } from 'lucide-react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@n0safe-labs/ui/components/shadcn/table'

import { EmptyState, FilteredEmptyState } from '@/components/dashboard'
import { cn } from '@/lib/utils'
import { AuthDashboardNodesNodeId } from '@/routes'

import { CopyButton } from '../../network/_components/copy-button'
import { Age } from '../../network/_components/network-copy'
import { formatCpu, formatMemory } from '../_utils/capacity'

import { EngineBadge } from './engine-badge'
import { NodeActionsMenu } from './node-actions-menu'
import { PresenceBadge } from './presence-badge'

import type { CapacityAmount, CapacityCeiling } from '../_utils/capacity'
import type {
    LifecycleNode,
    NodeLifecycleAction,
} from '../_utils/node-lifecycle-guard'
import type { NodeEngineState } from '../_utils/node-engine-state'
import type { NodePresence } from '../_utils/node-presence'

export interface NodeRow {
    nodeId: string
    displayName: string | null
    status: string
    lastSeenAt: string | null
    presence: NodePresence
    /** Null when the Swarm inventory read is pending or failed: not the same as "unknown". */
    engineState: NodeEngineState | null
    /** The Swarm node behind this registry row, when the engine knows one. */
    lifecycle: LifecycleNode | null
    /** Fleet-recorded ceiling; null means none set, not zero. */
    ceiling: CapacityCeiling
    /** Reserved budget summed from this node's allocations. */
    reserved: CapacityAmount
}

export function nodeLabel(row: {
    displayName: string | null
    nodeId: string
}): string {
    return row.displayName === null || row.displayName === ''
        ? row.nodeId.slice(0, 8)
        : row.displayName
}

/** Registry status other than `active` is worth saying; `active` only means "not revoked". */
function RegistryStatus({ status }: { status: string }) {
    if (status === 'active')
        return <span className="text-muted-foreground text-xs">registered</span>
    return (
        <Badge variant="outline" className="font-normal">
            {status}
        </Badge>
    )
}

export function NodesTable({
    rows,
    totalCount,
    onClearFilter,
    onAddNode,
    onAction,
    canManage,
}: {
    rows: readonly NodeRow[]
    totalCount: number
    onClearFilter: () => void
    onAddNode: () => void
    onAction: (node: LifecycleNode, action: NodeLifecycleAction) => void
    canManage: boolean
}) {
    if (totalCount === 0) {
        return (
            <EmptyState
                icon={Server}
                title="No nodes registered yet"
                description="A node appears here once it joins the mesh. Add one with a single-use join token, or use a join path from Network → Mesh."
                action={{
                    label: 'Add a node',
                    onClick: onAddNode,
                }}
            />
        )
    }
    if (rows.length === 0) {
        return (
            <FilteredEmptyState
                label="No node matches the selected filter."
                onClear={onClearFilter}
            />
        )
    }
    return (
        <Table>
            <TableHeader>
                <TableRow>
                    <TableHead>Node</TableHead>
                    <TableHead>Presence</TableHead>
                    <TableHead>Engine</TableHead>
                    <TableHead>Capacity</TableHead>
                    <TableHead>Registry</TableHead>
                    <TableHead>Last seen</TableHead>
                    <TableHead className="text-right">Open</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                </TableRow>
            </TableHeader>
            <TableBody>
                {rows.map((row) => {
                    return (
                        <TableRow
                            key={row.nodeId}
                            className={cn(
                                row.presence === 'offline' && 'opacity-60'
                            )}
                        >
                            <TableCell>
                                <div className="flex flex-col gap-0.5">
                                    <AuthDashboardNodesNodeId.Link
                                        nodeId={row.nodeId}
                                        className="font-medium hover:underline"
                                    >
                                        {nodeLabel(row)}
                                    </AuthDashboardNodesNodeId.Link>
                                    <span className="text-muted-foreground inline-flex items-center gap-1 font-mono text-xs">
                                        {row.nodeId.slice(0, 8)}
                                        <CopyButton
                                            value={row.nodeId}
                                            label={`Copy node id ${row.nodeId}`}
                                        />
                                    </span>
                                </div>
                            </TableCell>
                            <TableCell>
                                <PresenceBadge presence={row.presence} />
                            </TableCell>
                            <TableCell>
                                <EngineBadge state={row.engineState} />
                            </TableCell>
                            <TableCell className="text-sm tabular-nums">
                                {row.ceiling.cpuMillicores === null &&
                                row.ceiling.memoryMb === null ? (
                                    <span
                                        className="text-muted-foreground text-xs"
                                        title="No capacity ceiling is recorded for this node."
                                    >
                                        no ceiling
                                    </span>
                                ) : (
                                    <div className="flex flex-col gap-0.5">
                                        <span>
                                            {formatCpu(
                                                row.reserved.cpuMillicores
                                            )}{' '}
                                            /{' '}
                                            {formatCpu(
                                                row.ceiling.cpuMillicores
                                            )}
                                        </span>
                                        <span className="text-muted-foreground text-xs">
                                            {formatMemory(row.reserved.memoryMb)}{' '}
                                            /{' '}
                                            {formatMemory(
                                                row.ceiling.memoryMb
                                            )}{' '}
                                            reserved
                                        </span>
                                    </div>
                                )}
                            </TableCell>
                            <TableCell>
                                <RegistryStatus status={row.status} />
                            </TableCell>
                            <TableCell className="text-muted-foreground text-sm">
                                {row.presence === 'this-node' ? (
                                    'now'
                                ) : (
                                    <Age at={row.lastSeenAt} />
                                )}
                            </TableCell>
                            <TableCell className="text-right">
                                <AuthDashboardNodesNodeId.Link
                                    nodeId={row.nodeId}
                                    className="text-primary inline-flex items-center gap-1 text-sm font-medium hover:underline"
                                    aria-label={`Open ${nodeLabel(row)}`}
                                >
                                    Open <ArrowRight className="size-3.5" />
                                </AuthDashboardNodesNodeId.Link>
                            </TableCell>
                            <TableCell className="text-right">
                                {row.lifecycle === null ? (
                                    <span
                                        className="text-muted-foreground text-xs"
                                        title="This registry row has no Swarm node, so Swarm lifecycle actions do not apply."
                                    >
                                        not in Swarm
                                    </span>
                                ) : (
                                    <NodeActionsMenu
                                        node={row.lifecycle}
                                        onAction={onAction}
                                        disabled={!canManage}
                                    />
                                )}
                            </TableCell>
                        </TableRow>
                    )
                })}
            </TableBody>
        </Table>
    )
}
