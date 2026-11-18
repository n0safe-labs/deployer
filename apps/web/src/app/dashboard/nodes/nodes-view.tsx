'use client'

import { Info, Plus } from 'lucide-react'
import { useMemo, useState } from 'react'
import { z } from 'zod'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { useSafeQueryParamStatesFromZod } from '@n0safe-labs/use-safe-query-param-states-from-zod'

import {
    Freshness,
    PageFrame,
    StreamReconnectBanner,
} from '@/components/dashboard'
import { PartialBanner } from '@/components/dashboard/PageStates'
import { useNow } from '@/components/dashboard/use-now'
import { useClusterMaster, useClusterNodes } from '@/domains/cluster/hooks'
import {
    useFleetAdmissionRequests,
    useFleetAllocations,
    useFleetServersSuspense,
} from '@/domains/fleet/hooks'
import { useMeshLocalNode, useMeshSseState } from '@/domains/mesh/hooks'
import { useIngress } from '@/domains/reachability/hooks'
import { useCan } from '@/lib/access/permissions'
import { formatNumber } from '@/lib/format'
import { listQuerySchema, useListQuery } from '@/lib/query'

import { AddNodeDialog, AddNodePanel } from './_components/add-node-dialog'
import { CapacityTab } from './_components/capacity-tab'
import { FleetTab } from './_components/fleet-tab'
import { MembershipTab } from './_components/membership-tab'
import {
    NodeLifecycleDialog,
    type PendingNodeAction,
} from './_components/node-lifecycle-dialog'
import { capacityLedger, formatCpu, formatMemory } from './_utils/capacity'
import { clusterHealth } from './_utils/cluster-health'
import { membershipRows } from './_utils/membership'
import { reportedMetrics } from './_utils/node-metrics'
import { nodeLabel, sortNodeRows, type NodeRow } from './_utils/node-row'
import {
    liveNodeIds,
    nodeStatus,
} from './_utils/node-status'

import type { LifecycleNode } from './_utils/node-lifecycle-guard'

/** The tab is a navigation (push); every filter on it replaces history. */
const tabSchema = z.object({
    tab: z.enum(['fleet', 'membership', 'capacity']).default('fleet'),
})

/** `presence` is the fleet's own facet; `plane`/`join` belong to membership. */
const nodesQuerySchema = listQuerySchema.extend({
    presence: z.enum(['', 'live', 'stale', 'down', 'drained']).default(''),
    plane: z.enum(['', 'mismatch']).default(''),
    join: z.enum(['', '1']).default(''),
})

const TABS = [
    { id: 'fleet', label: 'Fleet' },
    { id: 'membership', label: 'Membership' },
    { id: 'capacity', label: 'Capacity' },
] as const

type Tab = (typeof TABS)[number]['id']

const TITLES: Record<Tab, string> = {
    fleet: 'Node fleet',
    membership: 'Cluster membership',
    capacity: 'Fleet capacity',
}

export function NodesSkeleton() {
    return (
        <PageFrame
            template="list"
            eyebrow="Nodes"
            title="Node fleet"
            shape="table"
            rows={3}
        />
    )
}

/**
 * Nodes — fleet, membership and capacity in one tab set.
 *
 * The three tabs answer three different questions over the same registry read:
 * is the machine present (`fleet`), can the cluster still decide (`membership`),
 * how much budget is left (`capacity`). Presence, scheduling and risk come from
 * `_utils/node-status`; the ledger comes from `_utils/capacity`; nothing here
 * re-derives either.
 */
export function NodesView() {
    const { data: serversData, dataUpdatedAt } = useFleetServersSuspense()
    const {
        data: clusterNodes,
        isError: clusterUnavailable,
        refetch: refetchCluster,
    } = useClusterNodes({ includeDown: true })
    const { data: localNode } = useMeshLocalNode()
    const { state: meshEvent, status: streamStatus } = useMeshSseState()
    const {
        data: allAllocations,
        isError: allocationsError,
        refetch: refetchAllocations,
    } = useFleetAllocations()
    const { data: master } = useClusterMaster()
    const { data: ingress } = useIngress()
    const { data: pendingAdmissions } = useFleetAdmissionRequests({
        status: 'pending',
    })
    const canJoin = useCan('cluster:join-token:reveal')
    const canOperate = useCan('node:operate')
    const now = useNow()

    const [{ tab: rawTab }, setTab] = useSafeQueryParamStatesFromZod(tabSchema, {
        history: 'push',
    })
    const tab: Tab = rawTab
    const query = useListQuery(nodesQuerySchema, { mode: 'inventory' })

    const [addOpen, setAddOpen] = useState(false)
    const [pendingAction, setPendingAction] =
        useState<PendingNodeAction | null>(null)

    const rows = useMemo<NodeRow[]>(() => {
        const live = liveNodeIds(meshEvent?.nodes ?? [])
        const localId =
            localNode?.nodeId ??
            meshEvent?.nodes.find((node) => node.local)?.nodeId ??
            null
        const swarmById = new Map(
            (clusterNodes ?? []).map((node) => [node.nodeId, node])
        )
        const allocationsByNode = new Map<
            string,
            { cpuMillicores: number; memoryMb: number; isEnabled: boolean }[]
        >()
        for (const allocation of allAllocations?.items ?? []) {
            const list = allocationsByNode.get(allocation.serverNodeId) ?? []
            list.push({
                cpuMillicores: allocation.cpuMillicores,
                memoryMb: allocation.memoryMb,
                isEnabled: allocation.isEnabled,
            })
            allocationsByNode.set(allocation.serverNodeId, list)
        }

        return serversData.items.map((item) => {
            const swarm = item.swarmNodeId
                ? (swarmById.get(item.swarmNodeId) ?? null)
                : null
            const status = nodeStatus({
                registry: item,
                engine: swarm
                    ? {
                          state: swarm.state,
                          availability: swarm.availability,
                      }
                    : null,
                now,
                liveIds: live,
                localNodeId: localId,
            })
            return {
                nodeId: item.nodeId,
                displayName: item.displayName,
                registryStatus: item.status,
                serverUrl: item.serverUrl,
                lastSeenAt: item.lastSeenAt,
                swarmNodeId: item.swarmNodeId ?? null,
                status,
                ledger: capacityLedger({
                    ceiling: {
                        cpuMillicores: item.maxCpuMillicores,
                        memoryMb: item.maxMemoryMb,
                    },
                    allocations: allocationsByNode.get(item.nodeId) ?? [],
                }),
                metrics: reportedMetrics(item.metrics),
                lifecycle: swarm
                    ? {
                          nodeId: swarm.nodeId,
                          hostname: swarm.hostname,
                          swarmRole: swarm.swarmRole,
                          availability: swarm.availability,
                          isMaster: swarm.isMaster,
                      }
                    : null,
            }
        })
    }, [serversData, clusterNodes, meshEvent, localNode, allAllocations, now])

    const allocationsKnown =
        allAllocations !== undefined && !allocationsError
    const sorted = sortNodeRows(rows, query.params.sort)
    const health = useMemo(
        () => clusterHealth(clusterNodes ?? []),
        [clusterNodes]
    )

    const liveCount = rows.filter(
        (row) =>
            row.status.presence === 'online' ||
            row.status.presence === 'this-node'
    ).length
    const overCommitted = rows.filter((row) => row.ledger.overCommitted).length
    const noCeiling = rows.filter(
        (row) =>
            row.ledger.ceiling.cpuMillicores === null &&
            row.ledger.ceiling.memoryMb === null
    ).length

    const narrowest = useMemo(() => {
        if (!allocationsKnown)
            return 'the allocation list has not loaded, so headroom is unknown'
        const withCeiling = rows.filter(
            (row) =>
                row.ledger.ceiling.cpuMillicores !== null ||
                row.ledger.ceiling.memoryMb !== null
        )
        if (withCeiling.length === 0) return 'no node has a ceiling yet'
        const least = withCeiling.reduce((min, row) => {
            const headroom = (candidate: NodeRow) =>
                candidate.ledger.headroom.cpuMillicores ??
                Number.POSITIVE_INFINITY
            return headroom(row) < headroom(min) ? row : min
        })
        const cpu = least.ledger.headroom.cpuMillicores
        const memory = least.ledger.headroom.memoryMb
        const room = `${formatCpu(cpu)}${memory === null ? '' : ` · ${formatMemory(memory)}`}`
        return `${nodeLabel(least)} has the least room: ${room} headroom`
    }, [allocationsKnown, rows])

    // The ledger sentence belongs on the ledger: the fleet tab states presence,
    // the capacity tab states headroom (wave-3 37 §3).
    const description =
        tab === 'fleet'
            ? `${formatNumber(liveCount)} live of ${formatNumber(rows.length)} registered`
            : tab === 'membership'
              ? 'One roster across the WireGuard mesh, the Swarm and the platform registry.'
              : !allocationsKnown
                ? 'The allocation list has not loaded, so committed and headroom are unavailable'
                : `${formatNumber(overCommitted)} over-committed · ${formatNumber(noCeiling)} without a ceiling · ${narrowest}`

    const membership = useMemo(
        () =>
            membershipRows({
                registry: rows.map((row) => ({
                    nodeId: row.nodeId,
                    displayName: row.displayName,
                    status: row.registryStatus,
                    lastSeenAt: row.lastSeenAt,
                    swarmNodeId: row.swarmNodeId,
                })),
                swarm: clusterNodes ?? [],
                mesh: ingress?.mesh.members ?? [],
            }),
        [rows, clusterNodes, ingress]
    )

    const masterRow = master
        ? (clusterNodes ?? []).find((node) => node.nodeId === master.nodeId)
        : null

    const [sortKey = '', sortDirection] = query.params.sort.split('.')
    const sortState = {
        key: sortKey === '' ? 'risk' : sortKey,
        dir: sortDirection === 'desc' ? ('desc' as const) : ('asc' as const),
    }

    return (
        <PageFrame
            template="list"
            eyebrow="Nodes"
            title={TITLES[tab]}
            description={description}
            actions={
                <>
                    <Button
                        type="button"
                        size="sm"
                        disabled={!canJoin}
                        aria-describedby={
                            canJoin ? undefined : 'add-node-reason'
                        }
                        onClick={() => {
                            setAddOpen(true)
                        }}
                    >
                        <Plus className="mr-1.5 size-4" aria-hidden />
                        Add node
                    </Button>
                    <Freshness dataUpdatedAt={dataUpdatedAt} />
                    {canJoin ? null : (
                        <span
                            id="add-node-reason"
                            className="text-muted-foreground basis-full text-xs"
                        >
                            Adding a node needs the platform administrator
                            capability.
                        </span>
                    )}
                </>
            }
        >
            <div className="space-y-4">
                <StreamReconnectBanner status={streamStatus} />

                <nav
                    aria-label="Nodes sections"
                    className="flex gap-1 border-b"
                >
                    {TABS.map((item) => (
                        <button
                            key={item.id}
                            type="button"
                            aria-current={tab === item.id ? 'page' : undefined}
                            className={
                                tab === item.id
                                    ? 'text-foreground border-foreground -mb-px border-b-2 px-3 py-2 text-sm font-medium'
                                    : 'text-muted-foreground hover:text-foreground px-3 py-2 text-sm'
                            }
                            onClick={() => {
                                setTab({ tab: item.id })
                            }}
                        >
                            {item.label}
                        </button>
                    ))}
                </nav>

                {clusterUnavailable ? (
                    <PartialBanner
                        message="The Swarm inventory did not answer, so engine state and scheduling are unknown."
                        sources={['Swarm inventory']}
                        onRetry={() => void refetchCluster()}
                    />
                ) : null}

                {allocationsError && tab === 'capacity' ? (
                    <PartialBanner
                        message="The allocation list did not answer, so committed and headroom cannot be computed."
                        sources={['Allocations']}
                        onRetry={() => void refetchAllocations()}
                    />
                ) : null}

                {tab === 'fleet' ? (
                    <FleetTab
                        rows={sorted}
                        filter={query.params.presence}
                        onFilter={(presence) => {
                            query.set({ presence })
                        }}
                        sort={sortState}
                        onSortChange={(next) => {
                            query.set({
                                sort:
                                    next.dir === 'desc'
                                        ? `${next.key}.desc`
                                        : next.key,
                            })
                        }}
                        canOperate={canOperate}
                        canJoin={canJoin}
                        search={query.params.q}
                        onSearch={(q) => {
                            query.set({ q })
                        }}
                        onAddNode={() => {
                            setAddOpen(true)
                        }}
                        onAction={(row, action) => {
                            if (row.lifecycle) {
                                setPendingAction({
                                    node: row.lifecycle,
                                    action,
                                })
                            }
                        }}
                        health={health}
                        healthKnown={clusterNodes !== undefined && !clusterUnavailable}
                        allocationsKnown={allocationsKnown}
                        engineKnown={clusterNodes !== undefined}
                    />
                ) : tab === 'membership' ? (
                    <MembershipTab
                        rows={membership}
                        plane={query.params.plane}
                        onPlane={(plane) => {
                            query.set({ plane: plane === 'mismatch' ? 'mismatch' : '' })
                        }}
                        health={health}
                        healthKnown={clusterNodes !== undefined && !clusterUnavailable}
                        engineKnown={clusterNodes !== undefined}
                        master={
                            master
                                ? {
                                      nodeId: master.nodeId,
                                      term: master.term,
                                      electedAt: master.electedAt,
                                      heartbeatAt: master.heartbeatAt,
                                  }
                                : null
                        }
                        masterName={
                            masterRow
                                ? masterRow.hostname || masterRow.nodeId.slice(0, 12)
                                : null
                        }
                        masterState={master?.state ?? null}
                        canManage={canOperate}
                        canJoin={canJoin}
                        onAction={(node, action) => {
                            setPendingAction({ node, action })
                        }}
                        joinOpen={query.params.join === '1'}
                        onToggleJoin={() => {
                            query.set({
                                join: query.params.join === '1' ? '' : '1',
                            })
                        }}
                        joinPanel={
                            <AddNodePanel
                                meshNodeIds={(meshEvent?.nodes ?? []).map(
                                    (node) => node.nodeId
                                )}
                                clusterNodes={(clusterNodes ?? []).map(
                                    (node) => ({
                                        nodeId: node.nodeId,
                                        state: node.state,
                                    })
                                )}
                            />
                        }
                        meshError={
                            ingress?.mesh.available === false
                                ? (ingress.mesh.lastError ??
                                  'The node did not answer over the mesh.')
                                : null
                        }
                    />
                ) : (
                    <CapacityTab
                        rows={sorted}
                        pendingAdmissions={
                            pendingAdmissions === undefined
                                ? null
                                : pendingAdmissions.items.length
                        }
                        allocationsKnown={allocationsKnown}
                    />
                )}

                {rows.length > 1 && tab === 'fleet' ? (
                    <p className="text-muted-foreground flex items-start gap-2 text-xs">
                        <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
                        The registry keeps every node that ever joined, so a
                        stale or offline row is evidence, not a list bug.
                    </p>
                ) : null}
            </div>

            <AddNodeDialog
                open={addOpen}
                onClose={() => {
                    setAddOpen(false)
                }}
                meshNodeIds={(meshEvent?.nodes ?? []).map((node) => node.nodeId)}
                clusterNodes={(clusterNodes ?? []).map((node) => ({
                    nodeId: node.nodeId,
                    state: node.state,
                }))}
            />
            <NodeLifecycleDialog
                pending={pendingAction}
                allNodes={rows
                    .map((row) => row.lifecycle)
                    .filter(
                        (node): node is LifecycleNode => node !== null
                    )}
                rows={rows}
                allocationsKnown={allocationsKnown}
                onClose={() => {
                    setPendingAction(null)
                }}
            />
        </PageFrame>
    )
}
