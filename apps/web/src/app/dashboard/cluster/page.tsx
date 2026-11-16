'use client'

import { Crown, Globe, Network, Server, ShieldCheck } from 'lucide-react'

import {
    Freshness,
    PageHeader,
    PageLoadingState,
    PageErrorState,
    StatStrip,
    StatStripItem,
    StatusBadge,
} from '@/components/dashboard'
import { MeshPulse } from '@/components/dashboard/MeshPulse'
import {
    useClusterMaster,
    useClusterNodes,
    useClusterSnapshot,
} from '@/domains/cluster/hooks'
import { AuthDashboardCluster } from '@/routes'

import { ClusterNodesTable } from './_components/cluster-nodes-table'
import { FleetWorkloadsPanel } from './_components/fleet-workloads-panel'
import { SwarmConfigPanel } from './_components/swarm-config-panel'
import { SwarmEventFeedPanel } from './_components/swarm-event-feed-panel'

/**
 * Cluster — the Swarm cluster view.
 *
 * Shows the local cluster snapshot (node/manager counts, roles, ingress),
 * the elected controlling master, and the fleet node inventory with
 * role + ingress controls.
 */
export default AuthDashboardCluster.Route(function DashboardClusterPage(
    _props: typeof AuthDashboardCluster.$Infer.Props
) {
    const {
        data: snapshot,
        isLoading: snapshotLoading,
        error: snapshotError,
        dataUpdatedAt: snapshotUpdatedAt,
        refetch,
    } = useClusterSnapshot()
    const {
        data: nodesData,
        isLoading: nodesLoading,
        error: nodesError,
    } = useClusterNodes({ includeDown: true })
    const { data: master } = useClusterMaster()

    const isLoading = snapshotLoading || nodesLoading
    const error = snapshotError ?? nodesError

    if (isLoading) return <PageLoadingState label="Loading cluster state…" />
    if (error) {
        return (
            <PageErrorState
                title="Unable to load cluster state"
                message={String(error)}
                onRetry={() => {
                    void refetch()
                }}
            />
        )
    }

    const localState = snapshot?.localNodeState ?? 'inactive'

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
                        snapshot?.clusterId
                            ? `${snapshot.clusterId.slice(0, 12)}…`
                            : undefined
                    }
                />
                <StatStripItem
                    icon={Server}
                    label="Nodes"
                    value={String(snapshot?.nodeCount ?? 0)}
                    hint={`${String(snapshot?.managerCount ?? 0)} managers`}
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
})
