import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { FleetService } from '../services/fleet.service'

/** Swarm membership and node evacuation are operational acts; a viewer keeps the reads. */
const CLUSTER_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator'] as const

/**
 * The Fleet section's procedures.
 *
 * The contract carries every URL, so each decorator names a procedure and nothing else.
 *
 * Access is delegated for every procedure: the fleet and runtime services decide what this
 * caller may read or change (node operation, join tokens, the engine) and the BFF forwards the
 * caller's credentials. The BFF re-implements none of those rules; the per-node `actions` it
 * returns only say what is worth offering, and the service stays the authority.
 */
@Controller()
export class FleetController {
    @Implement(bffContract.fleet.overview)
    overview() {
        return procedure(bffContract.fleet.overview)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                )
            )
            .effect(function* () {
                const fleet = yield* FleetService
                return yield* fleet.overview()
            })
    }

    @Implement(bffContract.fleet.platformServices)
    platformServices() {
        return procedure(bffContract.fleet.platformServices)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the orchestrator owns the platform services and answers for them; the BFF forwards the credentials'
                )
            )
            .effect(function* () {
                const fleet = yield* FleetService
                return yield* fleet.platformServices()
            })
    }

    @Implement(bffContract.fleet.node)
    node() {
        return procedure(bffContract.fleet.node)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.node(input.query.nodeId)
            })
    }

    @Implement(bffContract.fleet.admissions)
    admissions() {
        return procedure(bffContract.fleet.admissions)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.admissions(input.query?.status)
            })
    }

    @Implement(bffContract.fleet.membership)
    membership() {
        return procedure(bffContract.fleet.membership)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.membership(input?.query ?? {})
            })
    }

    @Implement(bffContract.fleet.containers)
    containers() {
        return procedure(bffContract.fleet.containers)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.containers(input.query ?? {})
            })
    }

    @Implement(bffContract.fleet.containerLogs)
    containerLogs() {
        return procedure(bffContract.fleet.containerLogs)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.containerLogs(
                    input.query.containerId,
                    input.query.tail
                )
            })
    }

    @Implement(bffContract.fleet.images)
    images() {
        return procedure(bffContract.fleet.images)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.images(input.query ?? {})
            })
    }

    @Implement(bffContract.fleet.imageScan)
    imageScan() {
        return procedure(bffContract.fleet.imageScan)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the runtime service decides whether this caller may read or run an image security scan on this node; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.imageScan(input.query)
            })
    }

    @Implement(bffContract.fleet.imageScanHistory)
    imageScanHistory() {
        return procedure(bffContract.fleet.imageScanHistory)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the runtime service decides whether this caller may read an image security scan on this node; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.imageScanHistory(input.query)
            })
    }

    @Implement(bffContract.fleet.volumes)
    volumes() {
        return procedure(bffContract.fleet.volumes)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.volumes(input.query ?? {})
            })
    }

    @Implement(bffContract.fleet.activity)
    activity() {
        return procedure(bffContract.fleet.activity)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.activity(input.query ?? {})
            })
    }

    @Implement(bffContract.fleet.activityStream)
    activityStream() {
        return procedure(bffContract.fleet.activityStream)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.activityStream(input.query ?? {})
            })
    }

    @Implement(bffContract.fleet.tasks)
    tasks() {
        return procedure(bffContract.fleet.tasks)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet service owns persisted task history and decides what the caller may see; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.tasks(input.query ?? {})
            })
    }

    @Implement(bffContract.fleet.serviceProvenance)
    serviceProvenance() {
        return procedure(bffContract.fleet.serviceProvenance)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet service owns persisted service operation provenance and decides what the caller may see; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.serviceProvenance(input.query ?? {})
            })
    }

    @Implement(bffContract.fleet.eventRetention)
    eventRetention() {
        return procedure(bffContract.fleet.eventRetention)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the BFF owns the fleet event retention policy row and delegates the caller check to auth; the BFF forwards the credentials'
                )
            )
            .effect(function* () {
                const fleet = yield* FleetService
                return yield* fleet.eventRetention()
            })
    }

    @Implement(bffContract.fleet.imageScanPolicy)
    imageScanPolicy() {
        return procedure(bffContract.fleet.imageScanPolicy)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the BFF owns the persisted image scan policy row and delegates the caller check to auth; the BFF forwards the credentials'
                )
            )
            .effect(function* () {
                const fleet = yield* FleetService
                return yield* fleet.imageScanPolicy()
            })
    }

    @Implement(bffContract.fleet.imageScanRollup)
    imageScanRollup() {
        return procedure(bffContract.fleet.imageScanRollup)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the BFF aggregates persisted scan rows and the runtime owns the scans; the BFF forwards the credentials'
                )
            )
            .effect(function* () {
                const fleet = yield* FleetService
                return yield* fleet.imageScanRollup()
            })
    }

    @Implement(bffContract.fleet.swarmServices)
    swarmServices() {
        return procedure(bffContract.fleet.swarmServices)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet service decides what the caller may see or change; the BFF forwards the credentials'
                )
            )
            .effect(function* () {
                const fleet = yield* FleetService
                return yield* fleet.swarmServices()
            })
    }

    @Implement(bffContract.fleet.swarmService)
    swarmService() {
        return procedure(bffContract.fleet.swarmService)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.swarmService(input.query.serviceName)
            })
    }

    @Implement(bffContract.fleet.swarmNetworks)
    swarmNetworks() {
        return procedure(bffContract.fleet.swarmNetworks)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the runtime service decides what the caller may see on this node; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.swarmNetworks(input.query ?? {})
            })
    }

    @Implement(bffContract.fleet.swarmEvents)
    swarmEvents() {
        return procedure(bffContract.fleet.swarmEvents)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the runtime service decides what the caller may see on this node; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.swarmEvents(input.query ?? {})
            })
    }

    @Implement(bffContract.fleet.changeNode)
    changeNode() {
        return procedure(bffContract.fleet.changeNode)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.changeNode(input.nodeId, input.action)
            })
    }

    @Implement(bffContract.fleet.previewNodeLifecycle)
    previewNodeLifecycle() {
        return procedure(bffContract.fleet.previewNodeLifecycle)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet service owns node lifecycle and decides whether this caller may preview a drain, pause or activate; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.previewNodeLifecycle(
                    input.nodeId,
                    input.action
                )
            })
    }

    @Implement(bffContract.fleet.applyNodeLifecycle)
    applyNodeLifecycle() {
        return procedure(bffContract.fleet.applyNodeLifecycle)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet service owns node lifecycle and decides whether this caller may apply a previewed drain, pause or activate with its confirm token; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.applyNodeLifecycle(
                    input.nodeId,
                    input.action,
                    input.confirmToken
                )
            })
    }

    @Implement(bffContract.fleet.nodeEvacuation)
    nodeEvacuation() {
        return procedure(bffContract.fleet.nodeEvacuation)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet service owns the evacuation reconciler and decides whether this caller may read its configuration and last sweep; the BFF forwards the credentials'
                )
            )
            .effect(function* () {
                const fleet = yield* FleetService
                return yield* fleet.nodeEvacuation()
            })
    }

    @Implement(bffContract.fleet.triggerNodeEvacuation)
    triggerNodeEvacuation() {
        return procedure(bffContract.fleet.triggerNodeEvacuation)
            .use(requireAuth())
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .use(
                accessDelegated(
                    'the fleet service decides whether this caller may operate the cluster and runs the sweep; the BFF forwards the credentials and re-checks the platform role'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.triggerNodeEvacuation(input)
            })
    }

    @Implement(bffContract.fleet.planRegionFailover)
    planRegionFailover() {
        return procedure(bffContract.fleet.planRegionFailover)
            .use(requireAuth())
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .use(
                accessDelegated(
                    'the fleet service derives the placement and ledgers the decision; the BFF forwards the credentials and re-checks the platform role'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.planRegionFailover(input)
            })
    }

    @Implement(bffContract.fleet.regionFailoverDecisions)
    regionFailoverDecisions() {
        return procedure(bffContract.fleet.regionFailoverDecisions)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet service owns the failover decision ledger; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.listRegionFailoverDecisions(
                    input.query?.environmentId,
                    input.query?.limit
                )
            })
    }

    @Implement(bffContract.fleet.updateNode)
    updateNode() {
        return procedure(bffContract.fleet.updateNode)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.updateNode(input)
            })
    }

    @Implement(bffContract.fleet.setCapacity)
    setCapacity() {
        return procedure(bffContract.fleet.setCapacity)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.setCapacity(input)
            })
    }

    @Implement(bffContract.fleet.saveAllocation)
    saveAllocation() {
        return procedure(bffContract.fleet.saveAllocation)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.saveAllocation(input)
            })
    }

    @Implement(bffContract.fleet.deleteAllocation)
    deleteAllocation() {
        return procedure(bffContract.fleet.deleteAllocation)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.deleteAllocation(input.serverNodeId)
            })
    }

    @Implement(bffContract.fleet.resolveAdmission)
    resolveAdmission() {
        return procedure(bffContract.fleet.resolveAdmission)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.resolveAdmission(input)
            })
    }

    @Implement(bffContract.fleet.issueJoinToken)
    issueJoinToken() {
        return procedure(bffContract.fleet.issueJoinToken)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.issueJoinToken(input)
            })
    }

    @Implement(bffContract.fleet.revokeJoinToken)
    revokeJoinToken() {
        return procedure(bffContract.fleet.revokeJoinToken)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.revokeJoinToken(input.id)
            })
    }

    @Implement(bffContract.fleet.issueGuest)
    issueGuest() {
        return procedure(bffContract.fleet.issueGuest)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.issueGuest(input)
            })
    }

    @Implement(bffContract.fleet.revokeGuest)
    revokeGuest() {
        return procedure(bffContract.fleet.revokeGuest)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.revokeGuest(input.nodeId)
            })
    }

    @Implement(bffContract.fleet.retryOverlay)
    retryOverlay() {
        return procedure(bffContract.fleet.retryOverlay)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                )
            )
            .effect(function* () {
                const fleet = yield* FleetService
                return yield* fleet.retryOverlay()
            })
    }

    @Implement(bffContract.fleet.containerAction)
    containerAction() {
        return procedure(bffContract.fleet.containerAction)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.containerAction(
                    input.containerId,
                    input.action
                )
            })
    }

    @Implement(bffContract.fleet.removeVolume)
    removeVolume() {
        return procedure(bffContract.fleet.removeVolume)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet service decides whether this caller may change the node; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.removeVolume(
                    input.nodeId,
                    input.name,
                    input.createdAt
                )
            })
    }

    @Implement(bffContract.fleet.pullImage)
    pullImage() {
        return procedure(bffContract.fleet.pullImage)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet service decides whether this caller may change the node; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.pullImage(input.nodeId, input.reference)
            })
    }

    @Implement(bffContract.fleet.pruneImages)
    pruneImages() {
        return procedure(bffContract.fleet.pruneImages)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.pruneImages(input.nodeId, input.all)
            })
    }

    @Implement(bffContract.fleet.scaleSwarmService)
    scaleSwarmService() {
        return procedure(bffContract.fleet.scaleSwarmService)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet service decides whether this caller may change the service; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.scaleSwarmService(
                    input.serviceId,
                    input.replicas
                )
            })
    }

    @Implement(bffContract.fleet.removeSwarmService)
    removeSwarmService() {
        return procedure(bffContract.fleet.removeSwarmService)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet service decides whether this caller may change the service; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.removeSwarmService(input.serviceId)
            })
    }

    @Implement(bffContract.fleet.rollbackSwarmService)
    rollbackSwarmService() {
        return procedure(bffContract.fleet.rollbackSwarmService)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet service decides whether this caller may change the service; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.rollbackSwarmService(input.serviceId)
            })
    }

    @Implement(bffContract.fleet.forceUpdateSwarmService)
    forceUpdateSwarmService() {
        return procedure(bffContract.fleet.forceUpdateSwarmService)
            .use(requireAuth())
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .use(
                accessDelegated(
                    'the fleet service decides whether this caller may change the service; the BFF forwards the credentials and re-checks the platform role'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.forceUpdateSwarmService(input.serviceId)
            })
    }

    @Implement(bffContract.fleet.updateEventRetention)
    updateEventRetention() {
        return procedure(bffContract.fleet.updateEventRetention)
            .use(requireAuth())
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .use(
                accessDelegated(
                    'the BFF owns the fleet event retention policy row; the BFF forwards the credentials and re-checks the platform role'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.updateEventRetention(input)
            })
    }

    @Implement(bffContract.fleet.updateImageScanPolicy)
    updateImageScanPolicy() {
        return procedure(bffContract.fleet.updateImageScanPolicy)
            .use(requireAuth())
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .use(
                accessDelegated(
                    'the BFF owns the persisted image scan policy row; the BFF forwards the credentials and re-checks the platform role'
                )
            )
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.updateImageScanPolicy(input)
            })
    }
}
