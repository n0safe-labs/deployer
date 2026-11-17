'use client'

import { Crown, Globe, Network, Server, ShieldCheck } from 'lucide-react'

import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'

import {
    Freshness,
    PageHeader,
    StatStrip,
    StatStripItem,
    StatusBadge,
} from '@/components/dashboard'
import { MeshPulse } from '@/components/dashboard/MeshPulse'
import {
    useClusterMaster,
    useClusterNodes,
    useClusterSnapshotSuspense,
} from '@/domains/cluster/hooks'

import { ClusterNodesTable } from './_components/cluster-nodes-table'
import { FleetWorkloadsPanel } from './_components/fleet-workloads-panel'
import { SwarmConfigPanel } from './_components/swarm-config-panel'
import { SwarmEventFeedPanel } from './_components/swarm-event-feed-panel'

export function ClusterSkeleton() {
    return (
        <div
            className="flex flex-col gap-6"
            aria-busy="true"
            aria-label="Loading cluster"
        >
            {/* The FRAME is static: the shell says which page this is instead of
                showing an anonymous grey block. */}
            <PageHeader
                title="Cluster"
                description="The Swarm command surface — live fleet spine, controlling master, and node inventory."
            />
            <Skeleton className="h-96 w-full rounded-xl" />
        </div>
    )
}

/**
 * Cluster — the Swarm cluster view.
 *
 * Shows the local cluster snapshot (node/manager counts, roles, ingress),
 * the elected controlling master, and the fleet node inventory with
 * role + ingress controls.
 */
export function ClusterView() {
    const { data: snapshot, dataUpdatedAt: snapshotUpdatedAt } =
        useClusterSnapshotSuspense()
    const { data: nodesData } = useClusterNodes({ includeDown: true })
    const { data: master } = useClusterMaster()

    const localState = snapshot.localNodeState

    return (
        <div className="flex flex-col gap-6">
            <PageHeader
                title="Cluster"
                description="The Swarm command surface — live fleet spine, controlling master, and node inventory."
                actions={<Freshness dataUpdatedAt={snapshotUpdatedAt} />}
            />

            {/* Signature: the live mesh pulse */}
            <MeshPulse />

            {/* Overview strip */}
            <StatStrip>
                <StatStripItem
                    icon={Network}
                    label="Cluster state"
                    value={<StatusBadge status={localState} />}
                    hint={
                        snapshot.clusterId
                            ? `${snapshot.clusterId.slice(0, 12)}…`
                            : undefined
                    }
                />
                <StatStripItem
                    icon={Server}
                    label="Nodes"
                    value={String(snapshot.nodeCount)}
                    hint={`${String(snapshot.managerCount)} managers`}
                />
                <StatStripItem
                    icon={Crown}
                    label="Controlling master"
                    value={
                        master?.nodeId ? (
                            <StatusBadge status={master.state} />
                        ) : (
                            '—'
                        )
                    }
                    hint={
                        master?.nodeId
                            ? `${master.nodeId.slice(0, 12)}… · term ${String(master.term)}`
                            : 'No master elected'
                    }
                />
                <StatStripItem
                    icon={ShieldCheck}
                    label="Control plane"
                    value={String(
                        (nodesData ?? []).filter(
                            (node) => node.swarmRole === 'manager'
                        ).length
                    )}
                    hint="reachable managers"
                />
            </StatStrip>

            {/* Node inventory — role/ingress edits go through the quorum-aware guard */}
            <ClusterNodesTable nodes={nodesData ?? []} />

            {/* Live fleet workloads — swarm services + tasks */}
            <FleetWorkloadsPanel />

            {/* Live orchestrator events — the SEQUENCE, which the state tables above
          cannot show, with task failure reasons attached server-side. */}
            <SwarmEventFeedPanel />

            {/* Swarm participation — how this node joins / its master policy */}
            <SwarmConfigPanel />

            <p className="text-muted-foreground flex items-center gap-1 text-xs">
                <Globe className="size-3" /> Ingress-tagged nodes receive public
                traffic via the Traefik swarm provider.
            </p>
        </div>
    )
}
