'use client'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { Time } from '@/components/dashboard/relative-time'
import { DataTableShell } from '@/components/data-table/DataTableShell'
import { formatNumber } from '@/lib/format'

import {
    registryStatus,
    visibleMembershipRows,
    type MembershipRow,
} from '../_utils/membership'

import { NodeActionsMenu } from './node-actions-menu'

import type { ClusterHealth } from '../_utils/cluster-health'
import type { LifecycleNode, NodeLifecycleAction } from '../_utils/node-lifecycle-guard'
import type { ReactNode } from 'react'

const VERDICT_TONE: Record<ClusterHealth['state'], string> = {
    writable: 'text-status-live',
    'at-risk': 'text-status-pending',
    'read-only': 'text-status-danger',
}

const VERDICT_WORD: Record<ClusterHealth['state'], string> = {
    writable: 'WRITABLE',
    'at-risk': 'AT RISK',
    'read-only': 'READ-ONLY',
}

const REGISTRY_WORD: Record<
    NonNullable<ReturnType<typeof registryStatus>>,
    string
> = {
    active: 'registered',
    suspect: 'suspect',
    draining: 'draining',
    revoked: 'revoked',
}

const MESH_PATH: Record<
    'self' | 'direct' | 'trying' | 'relay' | 'passive',
    string
> = {
    self: 'This node',
    direct: 'Direct',
    trying: 'Dialing',
    relay: 'Relay',
    passive: 'Peer dials',
}

/**
 * Membership — one roster, three planes.
 *
 * The page's single verdict is the control plane's writability; factories are
 * not coloured (only the verdict is). Swarm roles and capacity are deliberately
 * absent from each other's surface: this tab shows roles and reachability, the
 * Capacity tab shows numbers.
 */
export function MembershipTab({
    rows,
    plane,
    onPlane,
    health,
    healthKnown,
    engineKnown,
    master,
    masterName,
    masterState,
    canManage,
    canJoin,
    onAction,
    joinOpen,
    onToggleJoin,
    joinPanel,
    meshError,
}: {
    rows: readonly MembershipRow[]
    plane: string
    onPlane: (next: string) => void
    health: ClusterHealth
    /** False when the Swarm inventory did not answer: writability is unknown. */
    healthKnown: boolean
    /** False while the Swarm roster is still arriving. */
    engineKnown: boolean
    master: {
        nodeId: string
        term: number
        electedAt: string
        heartbeatAt: string
    } | null
    masterName: string | null
    masterState: string | null
    /** Lifecycle writes on a roster row (`node:operate`). */
    canManage: boolean
    /** Issuing a join token (`cluster:join-token:reveal`). */
    canJoin: boolean
    onAction: (node: LifecycleNode, action: NodeLifecycleAction) => void
    joinOpen: boolean
    onToggleJoin: () => void
    joinPanel: ReactNode
    meshError: string | null
}) {
    const managers = rows.filter((row) => row.swarm?.swarmRole === 'manager')
    const visible = visibleMembershipRows(rows, plane)

    return (
        <div className="space-y-5">
            <section
                aria-label="Cluster verdict"
                className="border-border/70 space-y-1 rounded-xl border px-4 py-3"
            >
                <p
                    className={`font-display text-lg font-semibold tracking-wide ${
                        healthKnown
                            ? VERDICT_TONE[health.state]
                            : 'text-status-idle'
                    }`}
                >
                    {healthKnown ? VERDICT_WORD[health.state] : 'UNKNOWN'}
                </p>
                <p className="text-muted-foreground text-sm tabular-nums">
                    {healthKnown
                        ? health.sentence
                        : 'The Swarm inventory did not answer, so writability is unknown.'}
                </p>
            </section>

            {engineKnown ? null : (
                <p className="text-muted-foreground text-sm" aria-busy="true">
                    Reading the Swarm roster: a row may show its Swarm plane as
                    missing until the inventory arrives.
                </p>
            )}

            <p className="text-sm">
                <span className="text-muted-foreground">Master </span>
                {!engineKnown ? (
                    <span className="text-muted-foreground">
                        reading the Swarm roster…
                    </span>
                ) : master === null ? (
                    <span className="text-muted-foreground">
                        no master reported
                    </span>
                ) : (
                    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="font-medium">
                            {masterName ?? master.nodeId.slice(0, 12)}
                        </span>
                        <span className="text-muted-foreground tabular-nums">
                            term {formatNumber(master.term)}
                        </span>
                        <span className="text-muted-foreground">
                            elected <Time iso={master.electedAt} />
                        </span>
                        <span className="text-muted-foreground">
                            heartbeat <Time iso={master.heartbeatAt} />
                        </span>
                        {masterState === null ? null : (
                            <span className="text-muted-foreground">
                                {masterState}
                            </span>
                        )}
                    </span>
                )}
            </p>

            <section aria-labelledby="managers-title" className="space-y-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h2 id="managers-title" className="text-sm font-medium">
                        Managers
                    </h2>
                    <p className="text-muted-foreground text-xs tabular-nums">
                        {healthKnown
                            ? `${String(health.reachable)} reachable of ${String(health.managers)}`
                            : 'reachability unknown'}
                    </p>
                </div>
                <DataTableShell
                    label="Manager roster"
                    rows={managers}
                    rowKey={(row) => row.key}
                    density="compact"
                    empty={
                        <p className="text-muted-foreground text-sm">
                            No manager is registered, so the cluster cannot
                            accept changes.
                        </p>
                    }
                    rowActions={(row) =>
                        row.swarm === null ? null : (
                            <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={!canManage}
                                onClick={() => {
                                    onAction(toLifecycle(row), 'demote')
                                }}
                            >
                                Demote
                            </Button>
                        )
                    }
                    rowActionsHeader="Raft"
                    columns={[
                        {
                            id: 'manager',
                            header: 'Manager',
                            priority: 1,
                            cell: (row) => (
                                <span className="flex flex-col">
                                    <span className="font-medium">
                                        {row.label}
                                    </span>
                                    <span className="text-muted-foreground font-mono text-xs">
                                        {row.key.slice(0, 12)}
                                    </span>
                                </span>
                            ),
                        },
                        {
                            id: 'role',
                            header: 'Swarm',
                            priority: 2,
                            cell: (row) => (
                                <span className="text-sm">
                                    manager
                                    {row.swarm?.isMaster ? ' · master' : ''}
                                    {row.swarm?.state === 'down'
                                        ? ' · down'
                                        : ''}
                                </span>
                            ),
                        },
                        {
                            id: 'planes',
                            header: 'Planes',
                            priority: 3,
                            cell: (row) => <PlaneSummary row={row} />,
                        },
                        {
                            id: 'heartbeat',
                            header: 'Heartbeat',
                            priority: 4,
                            nowrap: true,
                            cell: (row) => (
                                <Time
                                    iso={row.swarm?.lastHeartbeatAt ?? null}
                                    className="text-muted-foreground text-sm"
                                />
                            ),
                        },
                    ]}
                />
            </section>

            <section aria-labelledby="members-title" className="space-y-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h2 id="members-title" className="text-sm font-medium">
                        Members
                    </h2>
                    <div className="flex flex-wrap items-center gap-1">
                        <Button
                            type="button"
                            size="sm"
                            variant={plane === '' ? 'secondary' : 'ghost'}
                            aria-pressed={plane === ''}
                            onClick={() => {
                                onPlane('')
                            }}
                        >
                            All planes
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            variant={plane === 'mismatch' ? 'secondary' : 'ghost'}
                            aria-pressed={plane === 'mismatch'}
                            onClick={() => {
                                onPlane('mismatch')
                            }}
                        >
                            Mismatch
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            variant={joinOpen ? 'secondary' : 'outline'}
                            aria-expanded={joinOpen}
                            onClick={onToggleJoin}
                            disabled={!canJoin}
                        >
                            {joinOpen ? 'Close join' : 'Join a node'}
                        </Button>
                    </div>
                </div>

                {canJoin ? null : (
                    <p className="text-muted-foreground text-xs">
                        Issuing a join token needs the platform administrator
                        capability.
                    </p>
                )}

                {joinOpen ? (
                    <section
                        aria-label="Join a node"
                        className="border-border/70 rounded-xl border px-4 py-3"
                    >
                        {joinPanel}
                    </section>
                ) : null}

                {meshError === null ? null : (
                    <p className="text-status-pending text-sm">{meshError}</p>
                )}

                <DataTableShell
                    label="Cluster members"
                    rows={visible}
                    rowKey={(row) => row.key}
                    stickyHeader
                    mobileFamily="A"
                    filtered={{
                        active: plane === 'mismatch',
                        onClear: () => {
                            onPlane('')
                        },
                        label: 'Every plane knows every member.',
                    }}
                    empty={
                        <p className="text-muted-foreground text-sm">
                            No member is registered in the mesh, the Swarm or
                            the registry yet.
                        </p>
                    }
                    rowActions={(row) =>
                        row.swarm === null ? (
                            <span className="text-muted-foreground text-xs">
                                No Swarm node
                            </span>
                        ) : (
                            <NodeActionsMenu
                                node={toLifecycle(row)}
                                onAction={(node, action) => {
                                    onAction(node, action)
                                }}
                                disabled={!canManage}
                            />
                        )
                    }
                    columns={[
                        {
                            id: 'member',
                            header: 'Member',
                            priority: 1,
                            cell: (row) => (
                                <span className="flex min-w-0 flex-col">
                                    <span className="truncate font-medium">
                                        {row.label}
                                    </span>
                                    <span className="text-muted-foreground font-mono text-xs">
                                        {row.mesh?.address ?? row.key.slice(0, 12)}
                                    </span>
                                </span>
                            ),
                        },
                        {
                            id: 'mesh',
                            header: 'Mesh',
                            priority: 2,
                            cell: (row) =>
                                row.mesh === null ? (
                                    <span className="text-muted-foreground text-xs">
                                        Not in mesh
                                    </span>
                                ) : (
                                    <span className="text-sm">
                                        {MESH_PATH[row.mesh.link.path]}
                                    </span>
                                ),
                        },
                        {
                            id: 'swarm',
                            header: 'Swarm',
                            priority: 3,
                            cell: (row) =>
                                row.swarm === null ? (
                                    <span className="text-muted-foreground text-xs">
                                        Not in Swarm
                                    </span>
                                ) : (
                                    <span className="text-sm">
                                        {row.swarm.swarmRole}
                                        {row.swarm.isMaster ? ' · master' : ''}
                                        {row.swarm.availability === 'drain'
                                            ? ' · drained'
                                            : row.swarm.availability === 'pause'
                                              ? ' · paused'
                                              : ''}
                                    </span>
                                ),
                        },
                        {
                            id: 'registry',
                            header: 'Registry',
                            priority: 4,
                            cell: (row) => {
                                const status = row.registry
                                    ? registryStatus(row.registry.status)
                                    : null
                                if (status === null)
                                    return (
                                        <span className="text-muted-foreground text-xs">
                                            Not registered
                                        </span>
                                    )
                                return (
                                    <span
                                        className={
                                            status === 'active'
                                                ? 'text-sm'
                                                : status === 'revoked'
                                                  ? 'text-muted-foreground text-sm'
                                                  : 'text-status-pending text-sm'
                                        }
                                    >
                                        {REGISTRY_WORD[status]}
                                    </span>
                                )
                            },
                        },
                        {
                            id: 'seen',
                            header: 'Seen',
                            priority: 5,
                            nowrap: true,
                            cell: (row) => (
                                <Time
                                    iso={
                                        row.registry?.lastSeenAt ??
                                        row.swarm?.lastHeartbeatAt ??
                                        null
                                    }
                                    className="text-muted-foreground text-sm"
                                />
                            ),
                        },
                    ]}
                />
            </section>
        </div>
    )
}

/** The three planes as words, in one cell: a mismatch names what is missing. */
function PlaneSummary({ row }: { row: MembershipRow }) {
    const planes = [
        row.mesh === null ? null : 'mesh',
        row.swarm === null ? null : 'swarm',
        row.registry === null ? null : 'registry',
    ].filter((plane): plane is string => plane !== null)
    return (
        <span
            className={
                row.mismatch
                    ? 'text-status-pending text-sm'
                    : 'text-muted-foreground text-sm'
            }
        >
            {planes.join(' · ') || 'none'}
        </span>
    )
}

function toLifecycle(row: MembershipRow): LifecycleNode {
    const swarm = row.swarm
    if (swarm === null)
        throw new Error(`Membership row ${row.key} has no Swarm node`)
    return {
        nodeId: swarm.nodeId,
        hostname: swarm.hostname,
        swarmRole: swarm.swarmRole,
        availability: swarm.availability,
        isMaster: swarm.isMaster,
    }
}
