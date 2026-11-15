'use client'

import { ArrowRight, Server } from 'lucide-react'
import { useRouter } from 'next/navigation'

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
import { AuthDashboardNetworkMesh, AuthDashboardNodesNodeId } from '@/routes'

import { CopyButton } from '../../network/_components/copy-button'
import { Age } from '../../network/_components/network-copy'

import { EngineBadge } from './engine-badge'
import { PresenceBadge } from './presence-badge'

import type { NodeEngineState } from '../_utils/node-engine-state'
import type { NodePresence } from '../_utils/node-presence'

export interface NodeRow {
    nodeId: string
    displayName: string | null
    status: string
    lastSeenAt: string | null
    presence: NodePresence
    engineState: NodeEngineState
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
}: {
    rows: readonly NodeRow[]
    totalCount: number
    onClearFilter: () => void
}) {
    const router = useRouter()
    if (totalCount === 0) {
        return (
            <EmptyState
                icon={Server}
                title="No nodes registered yet"
                description="A node appears here once it joins the mesh. Use a join path from Network → Mesh to add one."
                action={{
                    label: 'Add a node',
                    onClick: () => {
                        router.push(AuthDashboardNetworkMesh())
                    },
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
                    <TableHead>Registry</TableHead>
                    <TableHead>Last seen</TableHead>
                    <TableHead className="text-right">Open</TableHead>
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
                        </TableRow>
                    )
                })}
            </TableBody>
        </Table>
    )
}
