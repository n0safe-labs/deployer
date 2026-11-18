'use client'

import { Globe, Radio } from 'lucide-react'
import Link from 'next/link'

import { buttonVariants } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'

import { Freshness, PageHeader } from '@/components/dashboard'
import {
    useClusterMaster,
    useClusterNodes,
    useClusterSnapshotSuspense,
    useClusterTasks,
} from '@/domains/cluster/hooks'
import { AuthDashboardDockerActivity } from '@/routes'

import { ClusterNodesTable } from './_components/cluster-nodes-table'
import { ClusterSummary } from './_components/cluster-summary'
import { FleetWorkloadsPanel } from './_components/fleet-workloads-panel'
import { SwarmConfigPanel } from './_components/swarm-config-panel'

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
 * Shows the local cluster snapshot (node/manager counts with quorum), the
 * elected controlling master, and the fleet node inventory with lifecycle,
 * role and ingress controls.
 */
export function ClusterView() {
    const { data: snapshot, dataUpdatedAt: snapshotUpdatedAt } =
        useClusterSnapshotSuspense()
    const {
        data: nodesData,
        isError: nodesUnavailable,
        refetch: refetchNodes,
    } = useClusterNodes({ includeDown: true })
    const { data: master } = useClusterMaster()
    const { data: tasksData } = useClusterTasks()

    return (
        <div className="flex flex-col gap-6">
            <PageHeader
                title="Cluster"
                description="The Swarm command surface — live fleet spine, controlling master, and node inventory."
                actions={<Freshness dataUpdatedAt={snapshotUpdatedAt} />}
            />

            {/* One summary surface: swarm state, node counts, quorum and master. */}
            <ClusterSummary
                snapshot={snapshot}
                nodes={nodesData ?? []}
                nodesUnavailable={nodesUnavailable}
                master={master ?? undefined}
            />

            {/* Node inventory — role/ingress edits go through the quorum-aware guard */}
            <ClusterNodesTable
                nodes={nodesData ?? []}
                tasks={tasksData ?? []}
                unavailable={nodesUnavailable}
                onRetryNodes={() => void refetchNodes()}
            />

            {/* Live fleet workloads — swarm services + tasks */}
            <FleetWorkloadsPanel />

            {/* The event SEQUENCE lives on the activity surface, which already
                owns the swarm filter, task-error enrichment and history. */}
            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        <Radio className="h-4 w-4" />
                        Swarm event feed
                    </CardTitle>
                    <CardDescription>
                        Live orchestrator events and task failure reasons are on
                        Docker → Activity, filtered to swarm.
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    <Link
                        href={`${AuthDashboardDockerActivity()}?kind=swarm`}
                        className={buttonVariants({
                            variant: 'outline',
                            size: 'sm',
                        })}
                    >
                        Open swarm activity
                    </Link>
                </CardContent>
            </Card>

            {/* Swarm participation — how this node joins / its master policy */}
            <SwarmConfigPanel />

            <p className="text-muted-foreground flex items-center gap-1 text-xs">
                <Globe className="size-3" /> Ingress-tagged nodes receive public
                traffic via the Traefik swarm provider.
            </p>
        </div>
    )
}
