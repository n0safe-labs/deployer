import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@/core/modules/auth/orpc/middlewares'

import { FleetService } from '../services/fleet.service'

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
            .use(accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                ))
            .effect(function* () {
                const fleet = yield* FleetService
                return yield* fleet.overview()
            })
    }

    @Implement(bffContract.fleet.platformServices)
    platformServices() {
        return procedure(bffContract.fleet.platformServices)
            .use(requireAuth())
            .use(accessDelegated(
                    'the orchestrator owns the platform services and answers for them; the BFF forwards the credentials'
                ))
            .effect(function* () {
                const fleet = yield* FleetService
                return yield* fleet.platformServices()
            })
    }

    @Implement(bffContract.fleet.node)
    node() {
        return procedure(bffContract.fleet.node)
            .use(requireAuth())
            .use(accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                ))
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.node(input.query.nodeId)
            })
    }

    @Implement(bffContract.fleet.admissions)
    admissions() {
        return procedure(bffContract.fleet.admissions)
            .use(requireAuth())
            .use(accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                ))
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.admissions(input.query?.status)
            })
    }

    @Implement(bffContract.fleet.membership)
    membership() {
        return procedure(bffContract.fleet.membership)
            .use(requireAuth())
            .use(accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                ))
            .effect(function* () {
                const fleet = yield* FleetService
                return yield* fleet.membership()
            })
    }

    @Implement(bffContract.fleet.containers)
    containers() {
        return procedure(bffContract.fleet.containers)
            .use(requireAuth())
            .use(accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                ))
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.containers(input.query ?? {})
            })
    }

    @Implement(bffContract.fleet.containerLogs)
    containerLogs() {
        return procedure(bffContract.fleet.containerLogs)
            .use(requireAuth())
            .use(accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                ))
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.containerLogs(input.query.containerId, input.query.tail)
            })
    }

    @Implement(bffContract.fleet.images)
    images() {
        return procedure(bffContract.fleet.images)
            .use(requireAuth())
            .use(accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                ))
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.images(input.query ?? {})
            })
    }

    @Implement(bffContract.fleet.volumes)
    volumes() {
        return procedure(bffContract.fleet.volumes)
            .use(requireAuth())
            .use(accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                ))
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.volumes(input.query ?? {})
            })
    }

    @Implement(bffContract.fleet.activity)
    activity() {
        return procedure(bffContract.fleet.activity)
            .use(requireAuth())
            .use(accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                ))
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.activity(input.query ?? {})
            })
    }

    @Implement(bffContract.fleet.changeNode)
    changeNode() {
        return procedure(bffContract.fleet.changeNode)
            .use(requireAuth())
            .use(accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                ))
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.changeNode(input.nodeId, input.action)
            })
    }

    @Implement(bffContract.fleet.updateNode)
    updateNode() {
        return procedure(bffContract.fleet.updateNode)
            .use(requireAuth())
            .use(accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                ))
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.updateNode(input)
            })
    }

    @Implement(bffContract.fleet.setCapacity)
    setCapacity() {
        return procedure(bffContract.fleet.setCapacity)
            .use(requireAuth())
            .use(accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                ))
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.setCapacity(input)
            })
    }

    @Implement(bffContract.fleet.saveAllocation)
    saveAllocation() {
        return procedure(bffContract.fleet.saveAllocation)
            .use(requireAuth())
            .use(accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                ))
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.saveAllocation(input)
            })
    }

    @Implement(bffContract.fleet.deleteAllocation)
    deleteAllocation() {
        return procedure(bffContract.fleet.deleteAllocation)
            .use(requireAuth())
            .use(accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                ))
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.deleteAllocation(input.serverNodeId)
            })
    }

    @Implement(bffContract.fleet.resolveAdmission)
    resolveAdmission() {
        return procedure(bffContract.fleet.resolveAdmission)
            .use(requireAuth())
            .use(accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                ))
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.resolveAdmission(input)
            })
    }

    @Implement(bffContract.fleet.issueJoinToken)
    issueJoinToken() {
        return procedure(bffContract.fleet.issueJoinToken)
            .use(requireAuth())
            .use(accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                ))
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.issueJoinToken(input)
            })
    }

    @Implement(bffContract.fleet.revokeJoinToken)
    revokeJoinToken() {
        return procedure(bffContract.fleet.revokeJoinToken)
            .use(requireAuth())
            .use(accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                ))
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.revokeJoinToken(input.id)
            })
    }

    @Implement(bffContract.fleet.issueGuest)
    issueGuest() {
        return procedure(bffContract.fleet.issueGuest)
            .use(requireAuth())
            .use(accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                ))
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.issueGuest(input)
            })
    }

    @Implement(bffContract.fleet.revokeGuest)
    revokeGuest() {
        return procedure(bffContract.fleet.revokeGuest)
            .use(requireAuth())
            .use(accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                ))
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.revokeGuest(input.nodeId)
            })
    }

    @Implement(bffContract.fleet.retryOverlay)
    retryOverlay() {
        return procedure(bffContract.fleet.retryOverlay)
            .use(requireAuth())
            .use(accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                ))
            .effect(function* () {
                const fleet = yield* FleetService
                return yield* fleet.retryOverlay()
            })
    }

    @Implement(bffContract.fleet.containerAction)
    containerAction() {
        return procedure(bffContract.fleet.containerAction)
            .use(requireAuth())
            .use(accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                ))
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.containerAction(input.containerId, input.action)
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
                return yield* fleet.removeVolume(input.name)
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
                return yield* fleet.pullImage(input.reference)
            })
    }

    @Implement(bffContract.fleet.pruneImages)
    pruneImages() {
        return procedure(bffContract.fleet.pruneImages)
            .use(requireAuth())
            .use(accessDelegated(
                    'the fleet and runtime services decide what the caller may see or change; the BFF forwards the credentials'
                ))
            .effect(function* ({ input }) {
                const fleet = yield* FleetService
                return yield* fleet.pruneImages(input.all)
            })
    }
}
