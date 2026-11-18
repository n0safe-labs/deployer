'use client'


import { Status } from '@/components/dashboard/status/Status'
import { formatNumber, formatPercent } from '@/lib/format'
import { AuthDashboardDockerContainers } from '@/routes'

import { Band } from './band'
import { UnknownValue } from './unknown-value'

import type { WorkloadRow } from '../../_utils/overview'

const UNCOLLECTED = 'the engine does not collect per-container stats yet'

/**
 * Band 4 — what is eating the node. CPU and memory are collected per container
 * by the metrics stream, not in a batch read, so until that lands the columns
 * are `—` with the reason rather than `0 %`.
 */
export function WorkloadsBand({ rows }: { rows: readonly WorkloadRow[] }) {
    const anyMetrics = rows.some(
        (row) => row.cpuPercent !== null || row.memoryPercent !== null
    )
    return (
        <Band
            title="Workloads"
            meta={
                rows.length === 0 ? 'No live containers' : 'Top 5 by CPU'
            }
            action={
                <AuthDashboardDockerContainers.Link className="font-medium underline underline-offset-4">
                    All containers
                </AuthDashboardDockerContainers.Link>
            }
        >
            {rows.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                    No container on this engine is running or paused.
                </p>
            ) : (
                <>
                    <div className="text-muted-foreground grid grid-cols-[1fr_auto_auto_auto_auto] items-center gap-x-4 border-b pb-1 text-xs">
                        <span>Container</span>
                        <span className="text-right">CPU</span>
                        <span className="text-right">Memory</span>
                        <span className="text-right">Restarts</span>
                        <span className="w-24 text-right">State</span>
                    </div>
                    <ul className="divide-border/60 divide-y">
                        {rows.map((row) => (
                            <li
                                key={row.id}
                                className="grid grid-cols-[1fr_auto_auto_auto_auto] items-center gap-x-4 py-2 first:pt-1.5 last:pb-0"
                            >
                                <span className="min-w-0 truncate text-sm font-medium">
                                    {row.name}
                                </span>
                                <span className="text-right text-sm tabular-nums">
                                    {row.cpuPercent === null ? (
                                        <UnknownValue
                                            field="CPU"
                                            reason={UNCOLLECTED}
                                        />
                                    ) : (
                                        formatPercent(row.cpuPercent, {
                                            scale: 'percent',
                                        })
                                    )}
                                </span>
                                <span className="text-right text-sm tabular-nums">
                                    {row.memoryPercent === null ? (
                                        <UnknownValue
                                            field="Memory"
                                            reason={UNCOLLECTED}
                                        />
                                    ) : (
                                        formatPercent(row.memoryPercent, {
                                            scale: 'percent',
                                        })
                                    )}
                                </span>
                                <span className="text-right text-sm tabular-nums">
                                    {row.restartCount > 0 ? (
                                        formatNumber(row.restartCount)
                                    ) : (
                                        <UnknownValue
                                            field="Restarts"
                                            reason="the engine reports no restart count"
                                        />
                                    )}
                                </span>
                                <Status
                                    model="container"
                                    value={row.status}
                                    form="inline"
                                    size="sm"
                                    className="w-24 justify-end"
                                />
                            </li>
                        ))}
                    </ul>
                    {anyMetrics ? null : (
                        <p className="text-muted-foreground mt-2 text-xs">
                            CPU and memory are not collected on this engine
                            yet.
                        </p>
                    )}
                </>
            )}
        </Band>
    )
}
