'use client'

import Link from 'next/link'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'

import { EmptyState } from '@/components/dashboard/EmptyState'
import type { DataTableSort } from '@/components/data-table/DataTableShell'
import { installStage } from '@/lib/first-run/install-stage'
import { AuthDashboardProjects } from '@/routes'

import {
    matchesPresence,
    presenceCounts,
    PRESENCE_FILTERS,
    type NodeRow,
    type PresenceFilter,
} from '../_utils/node-row'

import { NodesTable } from './nodes-table'

import type { ClusterHealth } from '../_utils/cluster-health'
import type { NodeLifecycleAction } from '../_utils/node-lifecycle-guard'

/**
 * Fleet — "is this machine present, and how much room does it have".
 *
 * One quorum line, presence chips in the URL (`?presence=`, replace), then the
 * risk-sorted table. Capacity arithmetic lives on the Capacity tab; this surface
 * only prints the narrowest headroom in the header sentence.
 */
export function FleetTab({
    rows,
    filter,
    onFilter,
    sort,
    onSortChange,
    canOperate,
    canJoin,
    search,
    onSearch,
    onAddNode,
    onAction,
    health,
    healthKnown,
    allocationsKnown,
    engineKnown,
}: {
    /** Every registered node, unfiltered. */
    rows: readonly NodeRow[]
    filter: PresenceFilter
    onFilter: (next: PresenceFilter) => void
    sort: DataTableSort
    onSortChange: (next: DataTableSort) => void
    /** Lifecycle writes on a row (`node:operate`). */
    canOperate: boolean
    /** Issuing a join token (`cluster:join-token:reveal`). */
    canJoin: boolean
    /** `?q=` over name, id and hostname. */
    search: string
    onSearch: (next: string) => void
    onAddNode: () => void
    onAction: (row: NodeRow, action: NodeLifecycleAction) => void
    health: ClusterHealth
    /** False when the Swarm inventory did not answer: quorum is unknown, not zero. */
    healthKnown: boolean
    allocationsKnown: boolean
    engineKnown: boolean
}) {
    const counts = presenceCounts(rows)
    // The fleet count is the whole read this surface makes; `bare` at zero.
    const stage = installStage({ nodes: rows.length })
    const needle = search.trim().toLowerCase()
    const visible = rows.filter(
        (row) =>
            matchesPresence(row, filter) &&
            (needle === '' ||
                [row.displayName, row.nodeId, row.lifecycle?.hostname].some(
                    (value) => value?.toLowerCase().includes(needle) === true
                ))
    )

    const soleNode = rows.length === 1 ? rows[0] : undefined

    return (
        <div className="space-y-4">
            <p className="text-muted-foreground text-sm">
                {healthKnown
                    ? health.sentence
                    : 'Quorum unknown: the Swarm inventory did not answer.'}
            </p>

            {soleNode !== undefined && needle === '' ? (
                <FirstNodeBand
                    node={soleNode}
                    canJoin={canJoin}
                    onAddNode={onAddNode}
                />
            ) : (
                <div className="space-y-3">
                    {/* A presence filter over a fleet of zero is a control with
                        nothing to narrow (wave-4/25 §3: first-run suppresses it). */}
                    {rows.length === 0 ? null : (
                        <div className="flex flex-wrap items-center gap-2">
                            <Input
                                type="search"
                                aria-label="Search nodes by name, id or hostname"
                                placeholder="Search name, id, hostname"
                                value={search}
                                onChange={(event) => {
                                    onSearch(event.target.value)
                                }}
                                className="h-8 w-56"
                            />
                            <div
                                role="group"
                                aria-label="Filter nodes by state"
                                className="flex flex-wrap gap-1"
                            >
                                {PRESENCE_FILTERS.map((facet) => (
                                    <Button
                                        key={facet.id || 'all'}
                                        type="button"
                                        size="sm"
                                        variant={
                                            filter === facet.id
                                                ? 'secondary'
                                                : 'ghost'
                                        }
                                        aria-pressed={filter === facet.id}
                                        onClick={() => {
                                            onFilter(facet.id)
                                        }}
                                    >
                                        {facet.label}
                                        <span className="text-muted-foreground ml-1.5 tabular-nums">
                                            {counts[facet.id]}
                                        </span>
                                    </Button>
                                ))}
                            </div>
                        </div>
                    )}

                    <NodesTable
                        rows={visible}
                        sort={sort}
                        onSortChange={onSortChange}
                        filtered={filter !== '' || needle !== ''}
                        onClearFilter={() => {
                            onFilter('')
                            onSearch('')
                        }}
                        empty={
                            <EmptyState
                                variant={stage === 'bare' ? 'first-run' : 'zero'}
                                title="No nodes registered yet"
                                reason={
                                    canJoin
                                        ? 'A node appears here once it redeems a join token. A fleet is one machine to start.'
                                        : 'A node appears here once it redeems a join token. Ask an administrator for one.'
                                }
                                action={{
                                    label: 'Add a node',
                                    onClick: onAddNode,
                                    can: canJoin,
                                }}
                                docs="fleet"
                            />
                        }
                        onAction={onAction}
                        canManage={canOperate}
                        allocationsKnown={allocationsKnown}
                        engineKnown={engineKnown}
                    />
                </div>
            )}
        </div>
    )
}

/**
 * One node is not a fleet: the table would show a single row under a caveat
 * banner. This band states the three join stages, the fact that draining the
 * only node moves nothing, and the next action.
 */
function FirstNodeBand({
    node,
    canJoin,
    onAddNode,
}: {
    node: NodeRow
    canJoin: boolean
    onAddNode: () => void
}) {
    return (
        <section
            aria-labelledby="first-node-title"
            className="border-border/70 rounded-xl border px-4 py-4"
        >
            <h2 id="first-node-title" className="text-sm font-medium">
                One node is a working fleet — and a single point of failure.
            </h2>
            <p className="text-muted-foreground mt-1 text-sm">
                {node.displayName ?? node.nodeId.slice(0, 8)} runs every task.
                Draining it moves nothing, and removing it stops the platform, so
                capacity decisions start with a second machine.
            </p>
            <ol className="text-muted-foreground mt-3 space-y-1 text-sm">
                <li>1. Issue a single-use join token.</li>
                <li>
                    2. Run <code className="font-mono text-xs">deployer join</code>{' '}
                    on the new machine and paste the token.
                </li>
                <li>3. The node appears here once the mesh and Swarm admit it.</li>
            </ol>
            <div className="mt-3 flex flex-wrap items-center gap-3">
                <Button
                    type="button"
                    size="sm"
                    onClick={onAddNode}
                    disabled={!canJoin}
                >
                    Add a second node
                </Button>
                <Link
                    href={AuthDashboardProjects()}
                    className="text-sm font-medium underline underline-offset-4"
                >
                    Create a project
                </Link>
                {canJoin ? null : (
                    <span className="text-muted-foreground text-xs">
                        Issuing a join token needs the platform administrator
                        capability.
                    </span>
                )}
            </div>
        </section>
    )
}
