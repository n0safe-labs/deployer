'use client'

import Link from 'next/link'

import { Status } from '@/components/dashboard/status/Status'
import { DataTableShell } from '@/components/data-table/DataTableShell'
import { formatNumber } from '@/lib/format'
import { AuthDashboardNodesNodeId, AuthDashboardOperations } from '@/routes'

import { formatCpu, formatMemory } from '../_utils/capacity'
import { nodeLabel, type NodeRow } from '../_utils/node-row'

import { CapacityMeter } from './capacity-meter'

/**
 * Capacity — the fleet ledger.
 *
 * One row per node, committed against ceiling, over-committed first and "no
 * ceiling" last. Editing a budget belongs to the node's own Capacity tab; this
 * surface is read-only above `md` and refuses nothing it cannot do. A disabled
 * allocation is named in the trailing count, never added to committed.
 */
export function CapacityTab({
    rows,
    pendingAdmissions,
    allocationsKnown,
}: {
    rows: readonly NodeRow[]
    /** Pending admission count when the read answered; null hides the line. */
    pendingAdmissions: number | null
    allocationsKnown: boolean
}) {
    const ordered = [...rows].sort((a, b) => {
        const rank = (row: NodeRow) => {
            const noCeiling =
                row.ledger.ceiling.cpuMillicores === null &&
                row.ledger.ceiling.memoryMb === null
            if (noCeiling) return 2
            return row.ledger.overCommitted ? 0 : 1
        }
        const byRank = rank(a) - rank(b)
        if (byRank !== 0) return byRank
        const headroom = (row: NodeRow) =>
            row.ledger.headroom.cpuMillicores ?? Number.POSITIVE_INFINITY
        return headroom(a) - headroom(b)
    })

    const disabled = rows.reduce(
        (total, row) => ({
            count: total.count + row.ledger.disabled.count,
            cpuMillicores: total.cpuMillicores + row.ledger.disabled.cpuMillicores,
            memoryMb: total.memoryMb + row.ledger.disabled.memoryMb,
        }),
        { count: 0, cpuMillicores: 0, memoryMb: 0 }
    )

    return (
        <div className="space-y-4">
            <p className="text-muted-foreground text-sm">
                Committed is the sum of enabled allocations; usage is the
                engine&apos;s last sample and is never added to it.
                {pendingAdmissions === null ? null : (
                    <>
                        {' '}
                        {formatNumber(pendingAdmissions)} pending{' '}
                        {pendingAdmissions === 1 ? 'admission' : 'admissions'} —
                        decided in{' '}
                        <Link
                            href={`${AuthDashboardOperations()}?type=admission`}
                            className="text-foreground underline underline-offset-4"
                        >
                            Operations
                        </Link>
                        .
                    </>
                )}
            </p>

            <DataTableShell
                label="Fleet capacity ledger"
                caption={
                    !allocationsKnown
                        ? 'Allocation list not loaded: committed and headroom are unavailable'
                        : `${formatNumber(ordered.length)} nodes · ${
                              disabled.count === 0
                                  ? 'no disabled allocation'
                                  : `${formatNumber(disabled.count)} disabled allocation${disabled.count === 1 ? '' : 's'} (${formatCpu(disabled.cpuMillicores)} · ${formatMemory(disabled.memoryMb)}) not counted`
                          }`
                }
                rows={ordered}
                rowKey={(row) => row.nodeId}
                stickyHeader
                mobileFamily="B"
                empty={
                    <p className="text-muted-foreground text-sm">
                        No node is registered, so there is no capacity to
                        commit.
                    </p>
                }
                rowActions={(row) => (
                    <Link
                        href={`${AuthDashboardNodesNodeId({ nodeId: row.nodeId })}?tab=capacity`}
                        className="text-sm font-medium underline underline-offset-4"
                    >
                        {row.ledger.hasAllocation
                            ? 'Edit allocation'
                            : 'Grant allocation'}
                    </Link>
                )}
                rowActionsHeader=""
                columns={[
                    {
                        id: 'node',
                        header: 'Node',
                        priority: 1,
                        cell: (row) => (
                            <div className="flex flex-wrap items-baseline gap-1.5">
                                <Link
                                    href={`${AuthDashboardNodesNodeId({ nodeId: row.nodeId })}?tab=capacity`}
                                    className="text-foreground max-w-56 truncate font-medium underline-offset-4 hover:underline"
                                >
                                    {nodeLabel(row)}
                                </Link>
                                {/* A drained or paused node keeps its ledger row;
                                    the headroom it prints is simply not
                                    schedulable, which the word names. */}
                                {row.status.scheduling === 'drained' ||
                                row.status.scheduling === 'paused' ? (
                                    <Status
                                        model="nodeScheduling"
                                        value={row.status.scheduling}
                                        form="inline"
                                    />
                                ) : null}
                            </div>
                        ),
                    },
                    {
                        id: 'committed',
                        header: 'Committed / ceiling',
                        priority: 2,
                        cell: (row) => {
                            if (!allocationsKnown)
                                return (
                                    <span className="text-muted-foreground text-xs">
                                        Unavailable
                                    </span>
                                )
                            const noCeiling =
                                row.ledger.ceiling.cpuMillicores === null &&
                                row.ledger.ceiling.memoryMb === null
                            return (
                                <div className="space-y-1">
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
                        id: 'headroom',
                        header: 'Headroom',
                        priority: 3,
                        nowrap: true,
                        cell: (row) => {
                            if (!allocationsKnown)
                                return (
                                    <span className="text-muted-foreground text-xs">
                                        Unavailable
                                    </span>
                                )
                            const { headroom, overCommitted } = row.ledger
                            if (
                                headroom.cpuMillicores === null &&
                                headroom.memoryMb === null
                            )
                                return (
                                    <span className="text-muted-foreground text-xs">
                                        No ceiling
                                    </span>
                                )
                            const parts: string[] = []
                            if (headroom.cpuMillicores !== null) {
                                parts.push(
                                    overCommitted && headroom.cpuMillicores < 0
                                        ? formatCpu(
                                              Math.abs(
                                                  headroom.cpuMillicores
                                              )
                                          )
                                        : formatCpu(headroom.cpuMillicores)
                                )
                            }
                            if (headroom.memoryMb !== null) {
                                parts.push(
                                    overCommitted && headroom.memoryMb < 0
                                        ? formatMemory(
                                              Math.abs(headroom.memoryMb)
                                          )
                                        : formatMemory(headroom.memoryMb)
                                )
                            }
                            return (
                                <span
                                    className={
                                        overCommitted
                                            ? 'text-status-danger text-sm tabular-nums'
                                            : 'text-sm tabular-nums'
                                    }
                                >
                                    {overCommitted ? 'Over by ' : ''}
                                    {parts.join(' · ')}
                                </span>
                            )
                        },
                    },
                ]}
            />
        </div>
    )
}
