/**
 * GlobalClusterNodesRepository — enrolls the LOCAL platform node into the shared (Postgres) `cluster_nodes` table.
 *
 * Why: `resource_ownership_index.owner_node_id` and `cluster_join_grants` have hard FKs → `cluster_nodes.node_id` (the
 * platform UUID). If the node is never enrolled, every mesh resource registration fails with a foreign key violation. The
 * fleet view (`FleetRepository.listServersWithMetrics`) also reads this table.
 *
 * The row is keyed by the PLATFORM node UUID (`SystemMeshConfigService.getNodeId()`, same as `node_config.nodeId`) — NOT
 * the docker engine node id (non-uuid).
 *
 * It also appends the node's own resource samples to `cluster_node_metrics` — the ONLY writer of that table. Reads are
 * `FleetRepository.listServersWithMetrics` (newest sample) and `listNodeMetricSamples` (history).
 */

import { and, eq, lt } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    CLUSTER_NODE_RESOURCE_METRIC_VERSION,
    clusterNodeMetrics,
    clusterNodes,
    type ClusterNodeResourceSample,
} from '@deployer/nest-schema/global/fleet/cluster'

import {
    storage,
    type DatabasePort,
    type StorageFailure,
} from '../../database/storage'

import type { SystemMeshConfigServiceShape } from '../../mesh/services/system-mesh-config.service'

/** How much history a node keeps: one day at the inventory cadence fits a sparkline and a ledger. */
export const NODE_METRIC_RETENTION_MS = 24 * 60 * 60 * 1_000

export type GlobalClusterNodesRepositoryShape = {
    /**
     * Upsert the local platform node (idempotent by the unique `node_id`). Resolves true when the node is enrolled, false
     * when its identity is unresolvable (callers treat that as best-effort).
     */
    readonly enrollLocalNode: (options?: {
        swarmNodeId?: string
    }) => Effect.Effect<boolean, StorageFailure>
    /**
     * Append one resource sample for the local node and drop samples past the retention window. Resolves false when the
     * node has no identity yet, so a sample never invents a node row.
     */
    readonly recordLocalNodeSample: (
        sample: ClusterNodeResourceSample & { reportedAt: Date }
    ) => Effect.Effect<boolean, StorageFailure>
}

/** The mesh-identity fields this repository reads, and nothing else. */
type MeshIdentity = Pick<
    SystemMeshConfigServiceShape,
    'getNodeId' | 'getNodeServerUrl'
>

export class GlobalClusterNodesRepository extends Context.Service<
    GlobalClusterNodesRepository,
    GlobalClusterNodesRepositoryShape
>()('shared/GlobalClusterNodesRepository') {
    /**
     * Both collaborators are constructor arguments: the shape's channel is
     * `StorageFailure` alone, and yielding a tag here would widen it.
     */
    static readonly live = class GlobalClusterNodesRepositoryImpl implements GlobalClusterNodesRepositoryShape {
        constructor(
            private readonly database: Context.Service.Shape<
                typeof DatabasePort
            >,
            private readonly meshConfig: MeshIdentity
        ) {}

        enrollLocalNode(options?: {
            swarmNodeId?: string
        }): Effect.Effect<boolean, StorageFailure> {
            const { database, meshConfig } = this
            return Effect.gen(function* () {
                const nodeId = meshConfig.getNodeId()
                if (nodeId.length === 0) return false

                const serverUrl =
                    meshConfig.getNodeServerUrl() ?? 'http://localhost'
                const displayName = `node-${nodeId.slice(0, 8)}`
                const now = new Date()
                yield* storage(database, (db) =>
                    db
                        .insert(clusterNodes)
                        .values({
                            nodeId,
                            serverUrl,
                            displayName,
                            swarmNodeId: options?.swarmNodeId ?? null,
                            status: 'active',
                            healthy: true,
                            lastSeenAt: now,
                            updatedAt: now,
                        })
                        // A heartbeat is presence, not a lifecycle decision: `status` is owned by
                        // admission/revocation (a draining or revoked node must stay that way) and
                        // `healthy` by whoever measures health. Only the fields a heartbeat can know
                        // are written back (CLUSTER-010).
                        .onConflictDoUpdate({
                            target: clusterNodes.nodeId,
                            set: {
                                serverUrl,
                                displayName,
                                swarmNodeId: options?.swarmNodeId ?? undefined,
                                lastSeenAt: now,
                                updatedAt: now,
                            },
                        })
                )
                return true
            })
        }

        recordLocalNodeSample(
            sample: ClusterNodeResourceSample & { reportedAt: Date }
        ): Effect.Effect<boolean, StorageFailure> {
            const { database, meshConfig } = this
            return Effect.gen(function* () {
                const nodeId = meshConfig.getNodeId()
                if (nodeId.length === 0) return false

                yield* storage(database, (db) =>
                    db.insert(clusterNodeMetrics).values({
                        nodeId,
                        metrics: {
                            cpuUsage: sample.cpuUsage,
                            memoryUsage: sample.memoryUsage,
                            cpuMillicores: sample.cpuMillicores,
                            memoryTotalMb: sample.memoryTotalMb,
                            memoryUsedMb: sample.memoryUsedMb,
                            runningContainers: sample.runningContainers,
                        },
                        metricVersion: CLUSTER_NODE_RESOURCE_METRIC_VERSION,
                        reportedAt: sample.reportedAt,
                    })
                )

                // The table is append-only: without this the history read grows without bound.
                yield* storage(database, (db) =>
                    db
                        .delete(clusterNodeMetrics)
                        .where(
                            and(
                                eq(clusterNodeMetrics.nodeId, nodeId),
                                lt(
                                    clusterNodeMetrics.reportedAt,
                                    new Date(
                                        sample.reportedAt.getTime() -
                                            NODE_METRIC_RETENTION_MS
                                    )
                                )
                            )
                        )
                )

                return true
            })
        }
    }
}
