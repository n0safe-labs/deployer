'use client'

import { Server } from 'lucide-react'

import type {
    SwarmServiceRuntime,
    SwarmTaskRuntime,
} from '@deployer/contracts-entities'

import { EmptyState } from '@/components/dashboard'
import { DeferredLoading } from '@/components/dashboard/DeferredLoading'
import { PageError } from '@/components/dashboard/PageStates'
import { Status } from '@/components/dashboard/status/Status'
import {
    DataTableShell,
    type DataTableColumn,
} from '@/components/data-table/DataTableShell'
import { useNodeResources } from '@/domains/cluster/hooks'
import { formatNumber } from '@/lib/format'
import { AuthDashboardNodes, AuthDashboardServices } from '@/routes'

import { CopyableMono } from '../../../network/_components/copy-button'
import { NodeNetworkCard } from '../../../network/_components/node-network-card'


import type { NodeDetail } from '../_models/node-facts'
import type { ReactNode } from 'react'


const SERVICE_COLUMNS: readonly DataTableColumn<SwarmServiceRuntime>[] = [
    {
        id: 'name',
        header: 'Service',
        priority: 1,
        cell: (row) => <span className="font-medium">{row.name}</span>,
    },
    {
        id: 'mode',
        header: 'Mode',
        priority: 2,
        cell: (row) => (
            <span className="font-mono text-xs">
                {row.mode === 'replicated' && row.replicas !== null
                    ? `replicated × ${formatNumber(row.replicas)}`
                    : row.mode}
            </span>
        ),
    },
    {
        id: 'desired',
        header: 'Desired',
        align: 'end',
        priority: 3,
        cell: (row) => (
            <span className="tabular-nums">{formatNumber(row.desiredTasks)}</span>
        ),
    },
    {
        id: 'running',
        header: 'Running',
        align: 'end',
        priority: 4,
        cell: (row) => (
            <span className="tabular-nums">{formatNumber(row.runningTasks)}</span>
        ),
    },
    {
        id: 'image',
        header: 'Image',
        priority: 5,
        cell: (row) => (
            <span className="text-muted-foreground font-mono text-xs">
                {row.image || '—'}
            </span>
        ),
    },
]

const TASK_COLUMNS: readonly DataTableColumn<SwarmTaskRuntime>[] = [
    {
        id: 'task',
        header: 'Task',
        priority: 1,
        cell: (row) => (
            <span className="font-mono text-xs">{row.id.slice(0, 12)}</span>
        ),
    },
    {
        id: 'service',
        header: 'Service',
        priority: 2,
        cell: (row) => (
            <span className="font-medium">{row.serviceName || '—'}</span>
        ),
    },
    {
        id: 'slot',
        header: 'Slot',
        align: 'end',
        priority: 3,
        cell: (row) => (
            <span className="tabular-nums">
                {row.slot === null ? '—' : formatNumber(row.slot)}
            </span>
        ),
    },
    {
        id: 'state',
        header: 'State',
        priority: 4,
        // The engine's own task word, printed verbatim: the status vocabulary
        // has no swarm-task model yet (reported as a shared need), and a private
        // mapping here would be the second status table the audit deleted.
        cell: (row) => <span className="font-mono text-xs">{row.state}</span>,
    },
    {
        id: 'error',
        header: 'Error',
        priority: 5,
        cell: (row) =>
            row.error ? (
                <span className="text-destructive text-sm">{row.error}</span>
            ) : (
                <span className="text-muted-foreground">—</span>
            ),
    },
]

/**
 * Workloads — what runs here. Wave 2 split this fact across an Overview card, a
 * "Swarm resources" tab and a 10-row deployments tab; they answer one question,
 * so they are one panel, one read and one vocabulary.
 */
export function NodeWorkloadsTab({
    node,
    isLocal,
    runTotal,
}: {
    node: NodeDetail
    isLocal: boolean
    /** `meta.total` of the node-scoped run read; undefined while it loads or fails. */
    runTotal: number | undefined
}) {
    const { data: resources, isLoading, error, refetch } = useNodeResources(
        node.swarmNodeId ?? '',
        { enabled: node.swarmNodeId !== null }
    )

    const services = resources?.services ?? []
    const tasks = resources?.tasks ?? []

    return (
        <div className="space-y-6">
            <dl className="border-border/60 grid gap-x-6 gap-y-2 border-b pb-4 text-sm sm:grid-cols-2">
                <Fact label="Scheduling">
                    {node.scheduling === null ? (
                        <span className="text-muted-foreground">
                            Swarm inventory unavailable
                        </span>
                    ) : (
                        <Status
                            model="nodeScheduling"
                            value={node.scheduling}
                            form="inline"
                        />
                    )}
                </Fact>
                <Fact label="Deployment runs">
                    <span className="tabular-nums">
                        {runTotal === undefined ? '—' : formatNumber(runTotal)}
                    </span>
                </Fact>
                <Fact label="Swarm id">
                    {node.swarmNodeId === null ? (
                        <span className="text-muted-foreground">
                            Not registered with Swarm yet
                        </span>
                    ) : (
                        <CopyableMono
                            value={node.swarmNodeId}
                            label="Copy Swarm node id"
                        />
                    )}
                </Fact>
                <Fact label="Engine scope">
                    <span className="font-mono text-xs">
                        {isLocal ? 'local' : 'remote'}
                    </span>
                </Fact>
            </dl>

            {node.engineState === 'down' ? (
                <p className="text-status-danger text-sm">
                    The Swarm inventory reports this node down; the services
                    and tasks below are its last known placement.
                </p>
            ) : null}

            <NodeNetworkCard nodeId={node.nodeId} />

            {node.swarmNodeId === null ? (
                <EmptyState
                    icon={Server}
                    title="No resources to show yet"
                    description="This node has not completed a Swarm inventory sweep, so the engine cannot be asked for its services or tasks."
                    action={{ label: 'Open the fleet', href: AuthDashboardNodes() }}
                />
            ) : isLoading ? (
                <DeferredLoading busy shape="table" rows={4} />
            ) : error ? (
                <PageError
                    title="Could not read this node's resources"
                    message="The per-node Swarm aggregation did not answer. The node may be offline."
                    onRetry={() => void refetch()}
                    register="blocked"
                />
            ) : (
                <>
                    {isLocal ? null : (
                        <p className="text-muted-foreground text-xs">
                            For a remote node, service names and task placement
                            are exact; images, networks and volumes belong to
                            the node serving this dashboard.
                        </p>
                    )}
                    <DataTableShell
                        label="Services on this node"
                        caption="Services the Swarm schedules on this node"
                        rows={services}
                        columns={SERVICE_COLUMNS}
                        rowKey={(row) => row.id}
                        mobileFamily="A"
                        stickyHeader
                        empty={
                            <EmptyState
                                compact
                                title="No services scheduled here"
                                reason="Global services run on every node; replicated ones appear when one owns a task here."
                                action={{
                                    label: 'Open services',
                                    href: AuthDashboardServices(),
                                }}
                            />
                        }
                    />
                    <DataTableShell
                        label="Tasks on this node"
                        caption="Live task placement with the engine's own state word"
                        rows={tasks}
                        columns={TASK_COLUMNS}
                        rowKey={(row) => row.id}
                        mobileFamily="C"
                        stickyHeader
                        empty={
                            <EmptyState
                                compact
                                title="No tasks on this node"
                                reason="Tasks appear when a Swarm service places a container here."
                                action={{
                                    label: 'Open services',
                                    href: AuthDashboardServices(),
                                }}
                            />
                        }
                    />
                </>
            )}
        </div>
    )
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="flex items-baseline justify-between gap-3">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-right font-medium">{children}</dd>
        </div>
    )
}
