'use client'

import { useQuery } from '@tanstack/react-query'
import { ArrowLeft } from 'lucide-react'
import { useMemo } from 'react'

import { PageFrame, StreamReconnectBanner } from '@/components/dashboard'
import { PageError } from '@/components/dashboard/PageStates'
import { Status } from '@/components/dashboard/status/Status'
import { useNow } from '@/components/dashboard/use-now'
import { useClusterNodes } from '@/domains/cluster/hooks'
import { useDeploymentList } from '@/domains/deployment/hooks'
import { fleetEndpoints } from '@/domains/fleet/endpoints'
import { useFleetAllocations } from '@/domains/fleet/hooks'
import {
    useMeshLocalNode,
    useMeshNodeConfig,
    useMeshSseState,
} from '@/domains/mesh/hooks'
import { useCan } from '@/lib/access/permissions'
import { AuthDashboardNodes, AuthDashboardNodesNodeId } from '@/routes'
import { useParams, useSearchParams } from '@/routes/hooks'

import { CopyableMono } from '../../network/_components/copy-button'
import { capacityLedger, type AllocationFootprint } from '../_utils/capacity'
import { nodeEngineState } from '../_utils/node-engine-state'
import { reportedMetrics } from '../_utils/node-metrics'
import { liveNodeIds, nodeScheduling, nodeStatus } from '../_utils/node-status'

import { NodeCapacityTab } from './_components/node-capacity-tab'
import { NodeSettingsTab } from './_components/node-settings-tab'
import { NodeWorkloadsTab } from './_components/node-workloads-tab'
import { NODE_TABS, nodeTabFrom, type NodeTab } from './_models/node-tab'

import type { NodeDetail } from './_models/node-facts'
import type { NodeRow } from '../_utils/node-row'

const TAB_LABEL: Record<NodeTab, string> = {
    workloads: 'Workloads',
    capacity: 'Capacity',
    settings: 'Settings',
}

/**
 * Node workspace — one node, three tabs (wave-3 REWORK §2.2).
 *
 * The header carries the one state word (`nodePresence`, live mesh + last seen)
 * and the identity an operator copies; everything else belongs to a tab.
 * `?tab=` is the only tab state, so a tab is linkable and back/forward walk it.
 */
export function NodeDetailView() {
    const params = useParams(AuthDashboardNodesNodeId)
    const nodeId = params.nodeId
    const search = useSearchParams(AuthDashboardNodesNodeId)
    const tab = nodeTabFrom(search.tab)
    const now = useNow()
    const canOperate = useCan('node:operate')

    const servers = useQuery(
        fleetEndpoints.listServers.queryOptions({ input: { limit: 100 } })
    )
    const allocations = useFleetAllocations({ serverNodeId: nodeId })
    const { data: clusterNodes } = useClusterNodes({ includeDown: true })
    const { data: localNode } = useMeshLocalNode()
    const isLocal = localNode?.nodeId === nodeId
    const { data: localNodeConfig } = useMeshNodeConfig({ enabled: isLocal })
    const { state: meshEvent, status: streamStatus } = useMeshSseState()

    const node = useMemo<NodeDetail | null>(() => {
        // Match by nodeId (UUID) or swarmNodeId (Docker Swarm short id).
        const item = (servers.data?.items ?? []).find(
            (i) => i.nodeId === nodeId || i.swarmNodeId === nodeId
        )
        if (!item) return null
        const engineNode = item.swarmNodeId
            ? (clusterNodes ?? []).find((n) => n.nodeId === item.swarmNodeId)
            : undefined
        return {            nodeId: item.nodeId,
            swarmNodeId: item.swarmNodeId ?? null,
            serverUrl: item.serverUrl,
            displayName: item.displayName,
            hostname: engineNode?.hostname ?? '',
            status: item.status,
            lastSeenAt: item.lastSeenAt,
            platformRole: engineNode?.platformRole ?? 'both',
            isIngress: engineNode?.isIngress ?? false,
            // Null (not "unknown") when the Swarm inventory read failed.
            engineState:
                clusterNodes === undefined ? null : nodeEngineState(engineNode),
            // `pause` and `drain` both stop new work, but they are different
            // answers to "why"; the shared derivation keeps them apart.
            scheduling: nodeScheduling(engineNode),
            engineCapacity: {
                millicores:
                    engineNode?.capacity.nanoCpus == null
                        ? null
                        : Math.round(engineNode.capacity.nanoCpus / 1_000_000),
                memoryMb:
                    engineNode?.capacity.memoryBytes == null
                        ? null
                        : Math.round(
                              engineNode.capacity.memoryBytes / 1_048_576
                          ),
            },
            labels: engineNode?.labels ?? {},
            maxCpuMillicores: item.maxCpuMillicores,
            maxMemoryMb: item.maxMemoryMb,
            metrics: item.metrics,
            allocationSummary: item.allocationSummary,
        }
    }, [servers.data, clusterNodes, nodeId])

    const fleetAllocations = useFleetAllocations()

    const { data: deploymentsData } = useDeploymentList({
        query: {
            filter: { nodeId: { operator: 'eq' as const, value: nodeId } },
            limit: 1,
            offset: 0,
        },
    })

    // One row per registered node, composed from the same shared derivations
    // the fleet page uses. The lifecycle dialog needs its siblings' headroom to
    // name a drain destination, so this route reads the fleet allocation list.
    const rows = useMemo<NodeRow[]>(() => {
        const live = liveNodeIds(meshEvent?.nodes ?? [])
        const localId = localNode?.nodeId ?? null
        const swarmById = new Map(
            (clusterNodes ?? []).map((entry) => [entry.nodeId, entry])
        )
        const allocationsByNode = new Map<string, AllocationFootprint[]>()
        for (const allocation of fleetAllocations.data?.items ?? []) {
            const list = allocationsByNode.get(allocation.serverNodeId) ?? []
            list.push({
                cpuMillicores: allocation.cpuMillicores,
                memoryMb: allocation.memoryMb,
                isEnabled: allocation.isEnabled,
            })
            allocationsByNode.set(allocation.serverNodeId, list)
        }

        return (servers.data?.items ?? []).map((item) => {
            const swarm = item.swarmNodeId
                ? (swarmById.get(item.swarmNodeId) ?? null)
                : null
            return {
                nodeId: item.nodeId,
                displayName: item.displayName,
                registryStatus: item.status,
                serverUrl: item.serverUrl,
                lastSeenAt: item.lastSeenAt,
                swarmNodeId: item.swarmNodeId ?? null,
                status: nodeStatus({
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
                }),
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
    }, [
        servers.data,
        clusterNodes,
        meshEvent,
        localNode,
        fleetAllocations.data,
        now,
    ])

    const allocationsKnown =
        fleetAllocations.data !== undefined && !fleetAllocations.isError

    if (servers.isLoading) {
        return (
            <PageFrame
                template="detail"
                eyebrow="Node"
                title="Node"
                shape="detail"
            />
        )
    }
    if (servers.error && !node) {
        return (
            <PageFrame template="detail" eyebrow="Node" title="Node">
                <PageError
                    title="Failed to load the node"
                    message="The node registry could not be fetched. Check that the API is reachable, then retry."
                    onRetry={() => void servers.refetch()}
                />
            </PageFrame>
        )
    }
    if (!node) {
        return (
            <PageFrame template="detail" eyebrow="Node" title="Node not found">
                <PageError
                    title="No node carries this id"
                    message={`No node with id ${nodeId} is registered in this mesh. It may have been revoked, or the link is stale.`}
                    secondaryAction={
                        <AuthDashboardNodes.Link className="text-primary inline-flex items-center gap-1 text-sm font-medium hover:underline">
                            <ArrowLeft className="size-4" aria-hidden /> All
                            nodes
                        </AuthDashboardNodes.Link>
                    }
                />
            </PageFrame>
        )
    }

    const nodeName = node.displayName ?? node.nodeId.slice(0, 8)
    const selfRow =
        rows.find(
            (row) =>
                row.nodeId === node.nodeId ||
                row.swarmNodeId === node.swarmNodeId
        ) ?? null
    const presence = selfRow?.status.presence ?? 'offline'
    const runTotal = deploymentsData?.meta.total

    return (
        <PageFrame
            template="detail"
            eyebrow="Node"
            title={nodeName}
            chips={[
                <Status
                    key="presence"
                    model="nodePresence"
                    value={presence}
                    form="badge"
                    title={
                        node.lastSeenAt
                            ? `Last reported ${node.lastSeenAt}`
                            : 'This node has never reported'
                    }
                />,
            ]}
            description={
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span>
                        {isLocal
                            ? 'The node serving this dashboard.'
                            : 'A remote node in the mesh.'}
                        {node.hostname ? ` Hostname ${node.hostname}.` : ''}
                    </span>
                    <CopyableMono value={node.nodeId} label="Copy node id" />
                </span>
            }
        >
            <NodeTabStrip nodeId={node.nodeId} active={tab} />
            <StreamReconnectBanner status={streamStatus} />

            {tab === 'workloads' ? (
                <NodeWorkloadsTab
                    node={node}
                    isLocal={isLocal}
                    runTotal={runTotal}
                />
            ) : tab === 'capacity' ? (
                <NodeCapacityTab
                    key={node.nodeId}
                    node={node}
                    allocations={allocations.data?.items}
                    allocationsLoading={allocations.isLoading}
                    onRetryAllocations={() => void allocations.refetch()}
                    canOperate={canOperate}
                />
            ) : (
                <NodeSettingsTab
                    key={node.nodeId}
                    node={node}
                    rows={rows}
                    allocationsKnown={allocationsKnown}
                    localConfig={localNodeConfig}
                    isLocal={isLocal}
                    canOperate={canOperate}
                />
            )}
        </PageFrame>
    )
}

/**
 * The tabs are links, not buttons: one tab is one address, middle-click and
 * back/forward work, and the strip cannot drift from `?tab=`.
 */
function NodeTabStrip({ nodeId, active }: { nodeId: string; active: NodeTab }) {
    return (
        <nav aria-label="Node sections" className="-mb-2 flex gap-1 border-b">
            {NODE_TABS.map((tab) => (
                <AuthDashboardNodesNodeId.Link
                    key={tab}
                    nodeId={nodeId}
                    search={{ tab }}
                    aria-current={tab === active ? 'page' : undefined}
                    className={
                        tab === active
                            ? 'border-primary text-foreground -mb-px border-b-2 px-3 py-2 text-sm font-medium [@media(pointer:coarse)]:min-h-11'
                            : 'text-muted-foreground hover:text-foreground -mb-px border-b-2 border-transparent px-3 py-2 text-sm [@media(pointer:coarse)]:min-h-11'
                    }
                >
                    {TAB_LABEL[tab]}
                </AuthDashboardNodesNodeId.Link>
            ))}
        </nav>
    )
}
