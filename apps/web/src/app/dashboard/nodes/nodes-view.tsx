'use client'

import { Info, Plus } from 'lucide-react'
import { useMemo, useState } from 'react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'

import {
    Freshness,
    PageFrame,
    PageHeader,
    ScopeLabel,
    StreamReconnectBanner,
} from '@/components/dashboard'
import { useNow } from '@/components/dashboard/use-now'
import { useClusterNodes } from '@/domains/cluster/hooks'
import { useFleetServersSuspense } from '@/domains/fleet/hooks'
import { useMeshLocalNode, useMeshSseState } from '@/domains/mesh/hooks'
import { useIsPlatformAdmin } from '@/lib/access/platform-role'

import { AddNodeDialog } from './_components/add-node-dialog'
import {
    NodeLifecycleDialog,
    type PendingNodeAction,
} from './_components/node-lifecycle-dialog'
import { NodesTable, type NodeRow } from './_components/nodes-table'
import { nodeEngineState } from './_utils/node-engine-state'
import type { LifecycleNode } from './_utils/node-lifecycle-guard'
import {
    comparePresence,
    isPresent,
    liveNodeIds,
    nodePresence,
    type NodePresence,
} from './_utils/node-presence'

type PresenceFilter = 'all' | 'online' | 'stale' | 'offline'

const FILTERS: readonly { id: PresenceFilter; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'online', label: 'Online' },
    { id: 'stale', label: 'Stale' },
    { id: 'offline', label: 'Offline' },
]

/** `this-node` counts as online: it is answering this request. */
function matchesFilter(
    presence: NodePresence,
    filter: PresenceFilter
): boolean {
    if (filter === 'all') return true
    if (filter === 'stale') return presence === 'stale'
    if (filter === 'offline') return presence === 'offline'
    return isPresent(presence)
}

export function NodesSkeleton() {
    return (
        <PageFrame
            eyebrow="Nodes"
            title="Node fleet"
            description="Every node registered in the mesh and whether it is actually connected right now. Open a node to see its deployments, network identity and configuration."
        />
    )
}

/**
 * Nodes — the fleet view of the mesh.
 *
 * Presence (online / stale / offline) is derived from live mesh membership and
 * `lastSeenAt` by `nodePresence`, never from the registry's `status`/`healthy`,
 * which only describe the registry row and stay "active" for dead nodes. Engine
 * state comes from the Swarm inventory (`nodeEngineState`), so a stopped node
 * reads Down instead of "registered".
 */
export function NodesView() {
    // ── THE ONE READ THIS PAGE CANNOT PAINT WITHOUT ────────────────────────
    // `useSuspenseQuery` awaits the promise the server streamed for the same
    // cache entry, so the shell above renders immediately and this component
    // suspends until the registry arrives — without a second request.
    const { data: serversData, dataUpdatedAt } = useFleetServersSuspense()
    // The Swarm inventory is a SIDE read: when it fails, every Engine cell must
    // read "Unavailable" (null), never a fabricated `unknown`.
    const {
        data: clusterNodes,
        isError: clusterUnavailable,
        refetch: refetchCluster,
    } = useClusterNodes({ includeDown: true })
    const { data: localNode } = useMeshLocalNode()
    const { state: meshEvent, status: streamStatus } = useMeshSseState()
    const now = useNow()
    const [filter, setFilter] = useState<PresenceFilter>('all')
    const [addOpen, setAddOpen] = useState(false)
    const [pendingAction, setPendingAction] =
        useState<PendingNodeAction | null>(null)
    const canManage = useIsPlatformAdmin()

    const rows = useMemo<NodeRow[]>(() => {
        const live = liveNodeIds(meshEvent?.nodes ?? [])
        const localId =
            localNode?.nodeId ??
            meshEvent?.nodes.find((n) => n.local)?.nodeId ??
            null
        const engineBySwarmId = new Map(
            (clusterNodes ?? []).map((node) => [node.nodeId, node])
        )
        return serversData.items
            .map((item) => ({
                node: item,
                presence: nodePresence(item, now, live, localId),
            }))
            .sort(comparePresence)
            .map(({ node, presence }) => ({
                nodeId: node.nodeId,
                displayName: node.displayName,
                status: node.status,
                lastSeenAt: node.lastSeenAt,
                presence,
                engineState:
                    clusterNodes === undefined
                        ? null
                        : nodeEngineState(
                              node.swarmNodeId
                                  ? engineBySwarmId.get(node.swarmNodeId)
                                  : null
                          ),
                lifecycle: (() => {
                    const swarmNode = node.swarmNodeId
                        ? engineBySwarmId.get(node.swarmNodeId)
                        : undefined
                    return swarmNode
                        ? {
                              nodeId: swarmNode.nodeId,
                              hostname: swarmNode.hostname,
                              swarmRole: swarmNode.swarmRole,
                              availability: swarmNode.availability,
                              isMaster: swarmNode.isMaster,
                          }
                        : null
                })(),
            }))
    }, [serversData, clusterNodes, meshEvent, localNode, now])

    const lifecycleNodes = useMemo(
        () =>
            rows
                .map((row) => row.lifecycle)
                .filter((node): node is LifecycleNode => node !== null),
        [rows]
    )

    // No loading/error branch here: the suspense boundary owns the fallback, and a
    // rejected read throws to the page's error boundary instead of rendering a
    // second, competing verdict.

    const staleCount = rows.filter((r) => r.presence === 'stale').length
    const offlineCount = rows.filter((r) => r.presence === 'offline').length
    const counts: Record<PresenceFilter, number> = {
        all: rows.length,
        online: rows.filter((r) => isPresent(r.presence)).length,
        stale: staleCount,
        offline: offlineCount,
    }
    const visible = rows.filter((r) => matchesFilter(r.presence, filter))

    return (
        <div className="space-y-5">
            <PageHeader
                eyebrow="Nodes"
                title="Node fleet"
                description="Every node registered in the mesh and whether it is actually connected right now. Open a node to see its deployments, network identity and configuration."
                badge={<ScopeLabel scope="mesh" />}
                actions={
                    <>
                        {canManage ? (
                            <Button
                                type="button"
                                size="sm"
                                onClick={() => {
                                    setAddOpen(true)
                                }}
                            >
                                <Plus className="mr-1.5 size-4" />
                                Add node
                            </Button>
                        ) : null}
                        <Freshness dataUpdatedAt={dataUpdatedAt} />
                    </>
                }
            />

            <StreamReconnectBanner status={streamStatus} />

            {rows.length === 1 ? (
                <div
                    role="note"
                    className="border-border/60 bg-muted/30 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-4 py-3 text-sm"
                >
                    <span className="text-muted-foreground">
                        <span className="text-foreground font-medium">
                            This fleet has one node.
                        </span>{' '}
                        Add a second one before draining or removing this node,
                        so its tasks have somewhere to move.
                    </span>
                    {canManage ? (
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => {
                                setAddOpen(true)
                            }}
                        >
                            <Plus className="mr-1.5 size-4" /> Add a second node
                        </Button>
                    ) : null}
                </div>
            ) : null}

            {staleCount + offlineCount > 0 ? (
                <div
                    role="note"
                    className="border-border/60 bg-muted/30 flex items-start gap-2 rounded-lg border px-4 py-3 text-sm"
                >
                    <Info className="text-muted-foreground mt-0.5 size-4 shrink-0" />
                    <p className="text-muted-foreground">
                        {staleCount > 0 ? (
                            <>
                                <span className="text-foreground font-medium">
                                    {staleCount} stale{' '}
                                    {staleCount === 1 ? 'node' : 'nodes'}.
                                </span>{' '}
                                No heartbeat for 5 minutes to 24 hours —
                                probably restarting or briefly partitioned.
                            </>
                        ) : null}
                        {staleCount > 0 && offlineCount > 0 ? ' ' : null}
                        {offlineCount > 0 ? (
                            <>
                                <span className="text-foreground font-medium">
                                    {offlineCount} offline{' '}
                                    {offlineCount === 1 ? 'node' : 'nodes'}.
                                </span>{' '}
                                Silent for over 24 hours, revoked, or never
                                reported — only a row in the registry.
                            </>
                        ) : null}{' '}
                        They stay listed because the registry keeps every node
                        that ever joined.
                    </p>
                </div>
            ) : null}

            {clusterUnavailable ? (
                <p role="status" className="text-status-pending text-sm">
                    The Swarm inventory could not be loaded, so Engine shows
                    “Unavailable”.{' '}
                    <Button
                        variant="link"
                        size="sm"
                        className="h-auto p-0"
                        onClick={() => void refetchCluster()}
                    >
                        Retry
                    </Button>
                </p>
            ) : null}

            <Card>
                <CardHeader>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1.5">
                            <CardTitle>Registered nodes</CardTitle>
                            <CardDescription>
                                Online first. Presence is live mesh evidence,
                                Engine is the Docker engine’s own state, and
                                “Registry” is the node’s record — it stays
                                “registered” for a dead node.
                            </CardDescription>
                        </div>
                        <div
                            role="group"
                            aria-label="Filter nodes by presence"
                            className="flex gap-1"
                        >
                            {FILTERS.map((f) => (
                                <Button
                                    key={f.id}
                                    type="button"
                                    size="sm"
                                    variant={
                                        filter === f.id ? 'secondary' : 'ghost'
                                    }
                                    aria-pressed={filter === f.id}
                                    onClick={() => {
                                        setFilter(f.id)
                                    }}
                                >
                                    {f.label}
                                    <Badge
                                        variant="outline"
                                        className="ml-1.5 px-1.5 font-normal tabular-nums"
                                    >
                                        {counts[f.id]}
                                    </Badge>
                                </Button>
                            ))}
                        </div>
                    </div>
                </CardHeader>
                <CardContent>
                    <NodesTable
                        rows={visible}
                        totalCount={rows.length}
                        onClearFilter={() => {
                            setFilter('all')
                        }}
                        canManage={canManage}
                        onAddNode={() => {
                            setAddOpen(true)
                        }}
                        onAction={(node, action) => {
                            setPendingAction({ node, action })
                        }}
                    />
                </CardContent>
            </Card>
            <AddNodeDialog
                open={addOpen}
                onClose={() => {
                    setAddOpen(false)
                }}
                meshNodeIds={(meshEvent?.nodes ?? []).map(
                    (node) => node.nodeId
                )}
                clusterNodes={(clusterNodes ?? []).map((node) => ({
                    nodeId: node.nodeId,
                    state: node.state,
                }))}
            />
            <NodeLifecycleDialog
                pending={pendingAction}
                allNodes={lifecycleNodes}
                onClose={() => {
                    setPendingAction(null)
                }}
            />
        </div>
    )
}
