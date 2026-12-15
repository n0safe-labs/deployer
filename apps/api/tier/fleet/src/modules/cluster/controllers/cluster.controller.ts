import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { DockerEngine } from '@deployer/docker'
import { clusterContract } from '@deployer/fleet-contracts'
import { accessRequired, inBoundary, procedure } from '@deployer/nest-effect'
import {
    ClusterNodeRepository,
    NodeConfigRepository,
} from '@deployer/node-state'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import { attemptSync } from '@deployer/shared/core/utils/effects'
import { liveSnapshot } from '@deployer/shared/core/utils/live-snapshot/live-snapshot.utils'
import {
    SwarmCluster,
    SwarmParticipationDefaultsService,
} from '@deployer/swarm'

import { Cluster, Node } from '../../../core/access/fleet.resources'
import { SwarmParticipationPort } from '../cluster.ports'
import { ClusterEvents } from '../events/cluster-events'
import { ClusterService } from '../services/cluster/cluster.service'
import { NodeEvacuationService } from '../services/node-evacuation/node-evacuation.service'
import { RegionFailoverService } from '../services/region-failover/region-failover.service'

/**
 * Re-evaluation cadence for `streamSwarmConfig` — the interval the dashboard used
 * to poll this query at. Participation converges over seconds, not milliseconds.
 */
const SWARM_CONFIG_STREAM_INTERVAL_MS = 15_000

/**
 * The cluster surface. Request/response procedures resolve `ClusterService` from the module's Effect
 * context; the `stream*` procedures hand back the RxJS observables of the event hub (reached through
 * `ClusterEvents`). Every use case runs through the `.effect()` boundary.
 */

/** Swarm membership and node labels are operational acts: a viewer keeps the reads. */
const CLUSTER_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator']

@Controller()
export class ClusterController {
    @Implement(clusterContract.getSnapshot)
    getSnapshot() {
        return procedure(clusterContract.getSnapshot)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* () {
                const cluster = yield* ClusterService
                return yield* cluster.getSnapshot()
            })
    }

    @Implement(clusterContract.streamSnapshot)
    streamSnapshot() {
        return procedure(clusterContract.streamSnapshot)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* () {
                const events = yield* ClusterEvents
                return yield* attemptSync(() => events.observeSnapshot())
            })
    }

    @Implement(clusterContract.listNodes)
    listNodes() {
        return procedure(clusterContract.listNodes)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* ({ input }) {
                const cluster = yield* ClusterService
                return yield* cluster.listNodes(input.includeDown)
            })
    }

    @Implement(clusterContract.streamNodes)
    streamNodes() {
        return procedure(clusterContract.streamNodes)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* ({ input }) {
                const events = yield* ClusterEvents
                return yield* attemptSync(() =>
                    events.observeNodes(input.includeDown)
                )
            })
    }

    @Implement(clusterContract.getMaster)
    getMaster() {
        return procedure(clusterContract.getMaster)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* () {
                const cluster = yield* ClusterService
                return yield* cluster.getMaster()
            })
    }

    @Implement(clusterContract.getSwarmConfig)
    getSwarmConfig() {
        return procedure(clusterContract.getSwarmConfig)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* () {
                const cluster = yield* ClusterService
                return yield* cluster.getSwarmConfig()
            })
    }

    @Implement(clusterContract.streamSwarmConfig)
    streamSwarmConfig() {
        return procedure(clusterContract.streamSwarmConfig)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* ({ context }) {
                const cluster = yield* ClusterService
                const participation = yield* SwarmParticipationPort
                const engine = yield* DockerEngine
                const swarmCluster = yield* SwarmCluster
                const participationDefaults =
                    yield* SwarmParticipationDefaultsService
                const nodeConfig = yield* NodeConfigRepository
                const clusterNode = yield* ClusterNodeRepository
                // A poll runs on a timer, outside the request fiber: it re-enters the request boundary so it has the actor like any request.
                return liveSnapshot(
                    inBoundary(
                        context,
                        cluster
                            .getSwarmConfig()
                            .pipe(
                                Effect.provideService(
                                    SwarmParticipationPort,
                                    participation
                                ),
                                Effect.provideService(DockerEngine, engine),
                                Effect.provideService(
                                    SwarmCluster,
                                    swarmCluster
                                ),
                                Effect.provideService(
                                    SwarmParticipationDefaultsService,
                                    participationDefaults
                                ),
                                Effect.provideService(
                                    NodeConfigRepository,
                                    nodeConfig
                                ),
                                Effect.provideService(
                                    ClusterNodeRepository,
                                    clusterNode
                                )
                            )
                    ),
                    {
                        intervalMs: SWARM_CONFIG_STREAM_INTERVAL_MS,
                    }
                )
            })
    }

    @Implement(clusterContract.setSwarmConfig)
    setSwarmConfig() {
        return procedure(clusterContract.setSwarmConfig)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('operate')))
            .use(requirePlatformRole(CLUSTER_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const cluster = yield* ClusterService
                return yield* cluster.setSwarmConfig(input)
            })
    }

    @Implement(clusterContract.streamMaster)
    streamMaster() {
        return procedure(clusterContract.streamMaster)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* () {
                const events = yield* ClusterEvents
                return yield* attemptSync(() => events.observeMaster())
            })
    }

    @Implement(clusterContract.updateNode)
    updateNode() {
        return procedure(clusterContract.updateNode)
            .use(requireAuth())
            .use(accessRequired(Node.can('operate')))
            .use(requirePlatformRole(CLUSTER_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const cluster = yield* ClusterService
                return yield* cluster.updateNodeLabels(input.params.nodeId, {
                    platformRole: input.body?.platformRole,
                    ingress: input.body?.ingress,
                    labels: input.body?.labels,
                })
            })
    }

    @Implement(clusterContract.drainNode)
    drainNode() {
        return procedure(clusterContract.drainNode)
            .use(requireAuth())
            .use(accessRequired(Node.can('operate')))
            .use(requirePlatformRole(CLUSTER_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const cluster = yield* ClusterService
                return yield* cluster.setNodeAvailability(
                    input.params.nodeId,
                    'drain'
                )
            })
    }

    @Implement(clusterContract.activateNode)
    activateNode() {
        return procedure(clusterContract.activateNode)
            .use(requireAuth())
            .use(accessRequired(Node.can('operate')))
            .use(requirePlatformRole(CLUSTER_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const cluster = yield* ClusterService
                return yield* cluster.setNodeAvailability(
                    input.params.nodeId,
                    'active'
                )
            })
    }

    @Implement(clusterContract.pauseNode)
    pauseNode() {
        return procedure(clusterContract.pauseNode)
            .use(requireAuth())
            .use(accessRequired(Node.can('operate')))
            .use(requirePlatformRole(CLUSTER_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const cluster = yield* ClusterService
                return yield* cluster.setNodeAvailability(
                    input.params.nodeId,
                    'pause'
                )
            })
    }

    @Implement(clusterContract.promoteNode)
    promoteNode() {
        return procedure(clusterContract.promoteNode)
            .use(requireAuth())
            .use(accessRequired(Node.can('operate')))
            .use(requirePlatformRole(CLUSTER_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const cluster = yield* ClusterService
                return yield* cluster.setNodeRole(
                    input.params.nodeId,
                    'manager'
                )
            })
    }

    @Implement(clusterContract.demoteNode)
    demoteNode() {
        return procedure(clusterContract.demoteNode)
            .use(requireAuth())
            .use(accessRequired(Node.can('operate')))
            .use(requirePlatformRole(CLUSTER_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const cluster = yield* ClusterService
                return yield* cluster.setNodeRole(input.params.nodeId, 'worker')
            })
    }

    @Implement(clusterContract.removeNode)
    removeNode() {
        return procedure(clusterContract.removeNode)
            .use(requireAuth())
            .use(accessRequired(Node.can('operate')))
            .use(requirePlatformRole(CLUSTER_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const cluster = yield* ClusterService
                return yield* cluster.removeNode(
                    input.params.nodeId,
                    input.body.force
                )
            })
    }

    @Implement(clusterContract.getNodeEvacuationStatus)
    getNodeEvacuationStatus() {
        return procedure(clusterContract.getNodeEvacuationStatus)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* () {
                const evacuation = yield* NodeEvacuationService
                return yield* evacuation.status()
            })
    }

    @Implement(clusterContract.triggerNodeEvacuation)
    triggerNodeEvacuation() {
        return procedure(clusterContract.triggerNodeEvacuation)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('operate')))
            .use(requirePlatformRole(CLUSTER_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const evacuation = yield* NodeEvacuationService
                return yield* evacuation.trigger(input)
            })
    }

    @Implement(clusterContract.leaveSwarm)
    leaveSwarm() {
        return procedure(clusterContract.leaveSwarm)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('operate')))
            .use(requirePlatformRole(CLUSTER_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const cluster = yield* ClusterService
                return yield* cluster.leaveSwarm(input.force)
            })
    }

    @Implement(clusterContract.scaleService)
    scaleService() {
        return procedure(clusterContract.scaleService)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('operate')))
            .use(requirePlatformRole(CLUSTER_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const cluster = yield* ClusterService
                return yield* cluster.scaleService(
                    input.params.serviceId,
                    input.body.replicas
                )
            })
    }

    @Implement(clusterContract.removeService)
    removeService() {
        return procedure(clusterContract.removeService)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('operate')))
            .use(requirePlatformRole(CLUSTER_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const cluster = yield* ClusterService
                return yield* cluster.removeService(input.params.serviceId)
            })
    }

    @Implement(clusterContract.rollbackService)
    rollbackService() {
        return procedure(clusterContract.rollbackService)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('operate')))
            .use(requirePlatformRole(CLUSTER_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const cluster = yield* ClusterService
                return yield* cluster.rollbackService(input.params.serviceId)
            })
    }

    @Implement(clusterContract.forceUpdateService)
    forceUpdateService() {
        return procedure(clusterContract.forceUpdateService)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('operate')))
            .use(requirePlatformRole(CLUSTER_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const cluster = yield* ClusterService
                return yield* cluster.forceUpdateService(input.serviceId)
            })
    }

    @Implement(clusterContract.pruneImages)
    pruneImages() {
        return procedure(clusterContract.pruneImages)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('operate')))
            .use(requirePlatformRole(CLUSTER_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const cluster = yield* ClusterService
                return yield* cluster.pruneImages(input.all)
            })
    }

    @Implement(clusterContract.removeVolume)
    removeVolume() {
        return procedure(clusterContract.removeVolume)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('operate')))
            .use(requirePlatformRole(CLUSTER_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const cluster = yield* ClusterService
                yield* cluster.removeVolume({
                    name: input.name,
                    createdAt: input.createdAt,
                })
                return { name: input.name, removed: true as const }
            })
    }

    @Implement(clusterContract.pullImage)
    pullImage() {
        return procedure(clusterContract.pullImage)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('operate')))
            .use(requirePlatformRole(CLUSTER_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const cluster = yield* ClusterService
                return yield* cluster.pullImage(input.reference)
            })
    }

    @Implement(clusterContract.listServices)
    listServices() {
        return procedure(clusterContract.listServices)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* () {
                const cluster = yield* ClusterService
                return yield* cluster.listServices()
            })
    }

    @Implement(clusterContract.streamServices)
    streamServices() {
        return procedure(clusterContract.streamServices)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* () {
                const events = yield* ClusterEvents
                return yield* attemptSync(() => events.observeServices())
            })
    }

    @Implement(clusterContract.listTasks)
    listTasks() {
        return procedure(clusterContract.listTasks)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* ({ input }) {
                const cluster = yield* ClusterService
                return yield* cluster.listTasks({
                    serviceId: input.query?.serviceId,
                    nodeId: input.query?.nodeId,
                })
            })
    }

    @Implement(clusterContract.listTaskHistory)
    listTaskHistory() {
        return procedure(clusterContract.listTaskHistory)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* ({ input }) {
                const cluster = yield* ClusterService
                return yield* cluster.listTaskHistory(input.query ?? {})
            })
    }

    @Implement(clusterContract.listServiceOperations)
    listServiceOperations() {
        return procedure(clusterContract.listServiceOperations)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* ({ input }) {
                const cluster = yield* ClusterService
                return yield* cluster.listServiceOperations(input.query ?? {})
            })
    }

    @Implement(clusterContract.streamTasks)
    streamTasks() {
        return procedure(clusterContract.streamTasks)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* ({ input }) {
                const events = yield* ClusterEvents
                return yield* attemptSync(() =>
                    events.observeTasks(
                        input.query?.serviceId,
                        input.query?.nodeId
                    )
                )
            })
    }

    @Implement(clusterContract.getNodeResources)
    getNodeResources() {
        return procedure(clusterContract.getNodeResources)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* ({ input }) {
                const cluster = yield* ClusterService
                return yield* cluster.getNodeResources(input.query.nodeId)
            })
    }

    @Implement(clusterContract.streamNodeResources)
    streamNodeResources() {
        return procedure(clusterContract.streamNodeResources)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* ({ input }) {
                const cluster = yield* ClusterService
                return yield* cluster.nodeResourcesStream(input.query.nodeId)
            })
    }

    /**
     * Plan a cross-region failover and ledger the decision. This never moves a
     * workload: the result says `executed: false` and names the operator runbook.
     */
    @Implement(clusterContract.planRegionFailover)
    planRegionFailover() {
        return procedure(clusterContract.planRegionFailover)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('operate')))
            .use(requirePlatformRole(CLUSTER_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const failover = yield* RegionFailoverService
                return yield* failover.plan({
                    environmentId: input.environmentId,
                    projectId: input.projectId,
                    fromRegion: input.fromRegion,
                    regions: input.regions,
                    allowCrossRegionFailover: input.allowCrossRegionFailover,
                    availableRegions: input.availableRegions,
                    healthyRegions: input.healthyRegions,
                    replicas: input.replicas,
                })
            })
    }

    @Implement(clusterContract.listRegionFailoverDecisions)
    listRegionFailoverDecisions() {
        return procedure(clusterContract.listRegionFailoverDecisions)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('read')))
            .effect(function* ({ input }) {
                const failover = yield* RegionFailoverService
                return yield* failover.list(
                    input.query?.environmentId,
                    input.query?.limit
                )
            })
    }
}
