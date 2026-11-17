'use client'

import { Cpu } from 'lucide-react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@n0safe-labs/ui/components/shadcn/table'

import { EmptyState, StatusBadge } from '@/components/dashboard'

import { CopyableMono } from '../../../network/_components/copy-button'
import { NodeNetworkCard } from '../../../network/_components/node-network-card'
import { EngineBadge } from '../../_components/engine-badge'
import { formatMemory } from '../../_utils/capacity'

import type { NodeEngineState } from '../../_utils/node-engine-state'

export interface NodeDetail {
    nodeId: string
    /** The Docker Swarm node id this platform node registered as; null until its first inventory sweep. */
    swarmNodeId: string | null
    serverUrl: string
    displayName: string | null
    status: string
    lastSeenAt: string | null
    /** Null when the Swarm inventory read failed: unavailable, not "unknown". */
    engineState: NodeEngineState | null
    /** Engine labels; `{}` when the node carries none or the inventory read failed. */
    labels: Record<string, string>
    /** The fleet's recorded ceiling; null means none is set, not zero. */
    maxCpuMillicores: number | null
    maxMemoryMb: number | null
    /** Reserved budget summed from this node's allocations. */
    allocationSummary: {
        services: number
        cpuMillicores: number
        memoryMb: number
    }
}

export interface AllocationRow {
    id: string
    allocationMode: string
    cpuMillicores: number
    memoryMb: number
    maxServices: number | null
    isEnabled: boolean
}

export function NodeOverviewTab({
    node,
    replicaCount,
    allocations,
    onRetryAllocations,
}: {
    node: NodeDetail
    /** Replicas the swarm's agents report on this node, or null when the node is not in the live snapshot. */
    replicaCount: number | null
    /** `undefined` when the read has not produced data (pending or failed) — not the same as an empty list. */
    allocations: readonly AllocationRow[] | undefined
    onRetryAllocations: () => void
}) {
    return (
        <div className="space-y-5">
            <NodeNetworkCard nodeId={node.nodeId} />

            <Card>
                <CardHeader>
                    <CardTitle>Identity and registry</CardTitle>
                    <CardDescription>
                        How the node registry and the live mesh membership
                        describe this node.
                    </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 text-sm">
                    <Row label="Node id">
                        <CopyableMono
                            value={node.nodeId}
                            label="Copy node id"
                        />
                    </Row>
                    <Row label="Endpoint">
                        <CopyableMono
                            value={node.serverUrl}
                            label="Copy endpoint"
                        />
                    </Row>
                    <Row label="Registry status">
                        <span title="The registry record only: “active” means not revoked, not that the machine is up.">
                            {node.status}
                        </span>
                    </Row>
                    <Row label="Engine state">
                        <EngineBadge state={node.engineState} />
                    </Row>
                    <Row label="In the mesh">
                        {replicaCount === null
                            ? 'not in the live snapshot'
                            : `${String(replicaCount)} replica${replicaCount === 1 ? '' : 's'}`}
                    </Row>
                </CardContent>
            </Card>

            <Card>
                <CardHeader>
                    <CardTitle>Allocation</CardTitle>
                    <CardDescription>
                        The resource budget the fleet grants this node.
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    {allocations === undefined ? (
                        <p role="status" className="text-muted-foreground text-sm">
                            Allocation data is unavailable — it has not loaded,
                            or the fleet read failed.{' '}
                            <Button
                                variant="link"
                                size="sm"
                                className="h-auto p-0"
                                onClick={onRetryAllocations}
                            >
                                Retry
                            </Button>
                        </p>
                    ) : allocations.length === 0 ? (
                        <EmptyState
                            compact
                            icon={Cpu}
                            title="No allocation for this node"
                            description="Without an allocation the scheduler does not place services here. Grant one from this node's Capacity tab."
                        />
                    ) : (
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>Mode</TableHead>
                                    <TableHead className="text-right">
                                        CPU
                                    </TableHead>
                                    <TableHead className="text-right">
                                        Memory
                                    </TableHead>
                                    <TableHead className="text-right">
                                        Max services
                                    </TableHead>
                                    <TableHead>Enabled</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {allocations.map((a) => (
                                    <TableRow key={a.id}>
                                        <TableCell className="font-medium">
                                            {a.allocationMode}
                                        </TableCell>
                                        <TableCell className="text-right tabular-nums">
                                            {(a.cpuMillicores / 1000).toFixed(
                                                1
                                            )}{' '}
                                            vCPU
                                        </TableCell>
                                        <TableCell className="text-right tabular-nums">
                                            {formatMemory(a.memoryMb)}
                                        </TableCell>
                                        <TableCell className="text-right tabular-nums">
                                            {a.maxServices ?? 'unlimited'}
                                        </TableCell>
                                        <TableCell>
                                            <StatusBadge
                                                status={
                                                    a.isEnabled
                                                        ? 'active'
                                                        : 'inactive'
                                                }
                                            >
                                                {a.isEnabled
                                                    ? 'Enabled'
                                                    : 'Disabled'}
                                            </StatusBadge>
                                        </TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    )}
                </CardContent>
            </Card>
        </div>
    )
}

function Row({
    label,
    children,
}: {
    label: string
    children: React.ReactNode
}) {
    return (
        <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-muted-foreground">{label}</span>
            <span className="font-medium">{children}</span>
        </div>
    )
}
