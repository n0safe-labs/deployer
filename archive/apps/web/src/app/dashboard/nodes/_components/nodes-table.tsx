'use client'

import Link from 'next/link'

import { Time } from '@/components/dashboard/relative-time'
import { DataTableShell } from '@/components/data-table/DataTableShell'
import type { DataTableSort } from '@/components/data-table/DataTableShell'
import { AuthDashboardNodesNodeId } from '@/routes'

import { CopyButton } from '../../network/_components/copy-button'
import { nodeLabel, type NodeRow } from '../_utils/node-row'

import { CapacityMeter } from './capacity-meter'
import { NodeActionsMenu } from './node-actions-menu'
import { NodeStatusCell } from './node-status-cell'


import type { NodeLifecycleAction } from '../_utils/node-lifecycle-guard'
import type { ReactNode } from 'react'

/**
 * The fleet table: Node · Status · Capacity · Seen · ⋯.
 *
 * Five columns, no "Registry", no duplicate "Open": the name is the one link per
 * row. Status is the single state word from `node-status`; the registry row's
 * own status never gets a second badge here.
 */
export function NodesTable({
    rows,
    sort,
    onSortChange,
    onClearFilter,
    filtered,
    empty,
    onAction,
    canManage,
    allocationsKnown,
    engineKnown,
}: {
    rows: readonly NodeRow[]
    sort: DataTableSort
    onSortChange: (next: DataTableSort) => void
    onClearFilter: () => void
    filtered: boolean
    empty: ReactNode
    onAction: (row: NodeRow, action: NodeLifecycleAction) => void
    canManage: boolean
    allocationsKnown: boolean
    /** False while the Swarm inventory is still arriving. */
    engineKnown: boolean
}) {
    return (
        <DataTableShell
            label="Node fleet"
            caption={`${String(rows.length)} ${rows.length === 1 ? 'node' : 'nodes'}, most at risk first`}
            rows={rows}
            rowKey={(row) => row.nodeId}
            rowHref={(row) =>
                AuthDashboardNodesNodeId({ nodeId: row.nodeId })
            }
            stickyHeader
            mobileFamily="A"
            sort={sort}
            onSortChange={onSortChange}
            empty={empty}
            filtered={{ active: filtered, onClear: onClearFilter }}
            rowActions={(row) =>
                !engineKnown ? (
                    <span className="text-muted-foreground text-xs">
                        Reading Swarm…
                    </span>
                ) : row.lifecycle === null ? (
                    <span className="text-muted-foreground text-xs">
                        No Swarm node
                    </span>
                ) : (
                    <NodeActionsMenu
                        node={row.lifecycle}
                        onAction={(_node, action) => {
                            onAction(row, action)
                        }}
                        disabled={!canManage}
                    />
                )
            }
            columns={[
                {
                    id: 'node',
                    header: 'Node',
                    priority: 1,
                    sortKey: 'node',
                    cell: (row) => (
                        <div className="flex min-w-0 flex-col gap-0.5">
                            <Link
                                href={AuthDashboardNodesNodeId({
                                    nodeId: row.nodeId,
                                })}
                                className="text-foreground max-w-56 truncate font-medium underline-offset-4 hover:underline"
                            >
                                {nodeLabel(row)}
                            </Link>
                            <span className="text-muted-foreground inline-flex items-center gap-1 font-mono text-xs">
                                {row.nodeId.slice(0, 8)}
                                <CopyButton
                                    value={row.nodeId}
                                    label={`Copy node id ${row.nodeId}`}
                                />
                            </span>
                        </div>
                    ),
                },
                {
                    id: 'status',
                    header: 'Status',
                    priority: 2,
                    sortKey: 'risk',
                    cell: (row) => (
                        <NodeStatusCell
                            status={row.status}
                            lastSeenAt={row.lastSeenAt}
                        />
                    ),
                },
                {
                    id: 'capacity',
                    header: 'Capacity',
                    priority: 3,
                    sortKey: 'headroom',
                    cell: (row) => {
                        if (!allocationsKnown)
                            return (
                                <span className="text-muted-foreground text-xs">
                                    Allocation read failed
                                </span>
                            )
                        const noCeiling =
                            row.ledger.ceiling.cpuMillicores === null &&
                            row.ledger.ceiling.memoryMb === null
                        return (
                            <div className="space-y-1 text-sm">
                                <CapacityMeter
                                    ledger={row.ledger}
                                    metrics={row.metrics}
                                />
                                {noCeiling ? (
                                    <Link
                                        href={`${AuthDashboardNodesNodeId({ nodeId: row.nodeId })}?tab=capacity`}
                                        className="text-muted-foreground hover:text-foreground text-xs underline underline-offset-4"
                                    >
                                        Set a ceiling
                                    </Link>
                                ) : null}
                            </div>
                        )
                    },
                },
                {
                    id: 'seen',
                    header: 'Seen',
                    priority: 4,
                    sortKey: 'seen',
                    nowrap: true,
                    cell: (row) =>
                        row.status.presence === 'this-node' ? (
                            <span className="text-muted-foreground text-sm">
                                now
                            </span>
                        ) : (
                            <Time
                                iso={row.lastSeenAt}
                                className="text-muted-foreground text-sm"
                            />
                        ),
                },
            ]}
        />
    )
}
