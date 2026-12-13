import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { meshContract } from '@deployer/fleet-contracts'
import { accessPublic, accessRequired, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { Cluster, Mesh, Node } from '../../core/access/fleet.resources'

import { MeshView } from './mesh-view.service'

/** The mesh as the dashboard sees it: the nodes, their replicas, and how a new node joins. All read from the agent. */
@Controller()
export class MeshViewController {
    @Implement(meshContract.getLocalNode)
    getLocalNode() {
        return procedure(meshContract.getLocalNode)
            .use(requireAuth())
            .use(accessRequired(Mesh.can('read')))
            .effect(function* () {
                const view = yield* MeshView
                return yield* view.localNode()
            })
    }

    @Implement(meshContract.listPeers)
    listPeers() {
        return procedure(meshContract.listPeers)
            .use(requireAuth())
            .use(accessRequired(Mesh.can('read')))
            .effect(function* ({ input }) {
                const view = yield* MeshView
                return yield* view.peers(input.query ?? {})
            })
    }

    @Implement(meshContract.membershipSnapshot)
    membershipSnapshot() {
        return procedure(meshContract.membershipSnapshot)
            .use(requireAuth())
            .use(accessRequired(Mesh.can('read')))
            .effect(function* ({ input }) {
                const view = yield* MeshView
                return yield* view.snapshot(input.query ?? {})
            })
    }

    @Implement(meshContract.streamTopology)
    streamTopology() {
        return procedure(meshContract.streamTopology)
            .use(requireAuth())
            .use(accessRequired(Mesh.can('read')))
            .effect(function* ({ input }) {
                const view = yield* MeshView
                return yield* view.topology(input.query ?? {})
            })
    }

    @Implement(meshContract.lookupResource)
    lookupResource() {
        return procedure(meshContract.lookupResource)
            .use(requireAuth())
            .use(accessRequired(Mesh.can('read')))
            .effect(function* ({ input }) {
                const view = yield* MeshView
                return yield* view.lookup(input)
            })
    }

    @Implement(meshContract.issueJoinToken)
    issueJoinToken() {
        return procedure(meshContract.issueJoinToken)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('join-token:reveal')))
            .effect(function* ({ input }) {
                const view = yield* MeshView
                return yield* view.issueToken(input)
            })
    }

    @Implement(meshContract.listJoinTokens)
    listJoinTokens() {
        return procedure(meshContract.listJoinTokens)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('join-token:reveal')))
            .effect(function* () {
                const view = yield* MeshView
                return yield* view.listJoinTokens()
            })
    }

    @Implement(meshContract.revokeJoinToken)
    revokeJoinToken() {
        return procedure(meshContract.revokeJoinToken)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('join-token:reveal')))
            .effect(function* ({ input }) {
                const view = yield* MeshView
                return yield* view.revokeJoinToken(input.params.id)
            })
    }

    @Implement(meshContract.overlayAdmission)
    overlayAdmission() {
        return procedure(meshContract.overlayAdmission)
            .use(requireAuth())
            .use(accessRequired(Mesh.can('read')))
            .effect(function* () {
                const view = yield* MeshView
                return yield* view.overlayAdmission()
            })
    }

    @Implement(meshContract.retryOverlayAdmission)
    retryOverlayAdmission() {
        return procedure(meshContract.retryOverlayAdmission)
            .use(requireAuth())
            .use(accessRequired(Node.can('operate')))
            .effect(function* () {
                const view = yield* MeshView
                return yield* view.retryOverlayAdmission()
            })
    }

    @Implement(meshContract.issueAdmission)
    issueAdmission() {
        return procedure(meshContract.issueAdmission)
            .use(requireAuth())
            .use(accessRequired(Cluster.can('join-token:reveal')))
            .effect(function* ({ input }) {
                const view = yield* MeshView
                return yield* view.issueAdmission(input)
            })
    }

    @Implement(meshContract.listAdmissions)
    listAdmissions() {
        return procedure(meshContract.listAdmissions)
            .use(requireAuth())
            .use(accessRequired(Mesh.can('read')))
            .effect(function* () {
                const view = yield* MeshView
                return yield* view.listAdmissions()
            })
    }

    @Implement(meshContract.revokeAdmission)
    revokeAdmission() {
        return procedure(meshContract.revokeAdmission)
            .use(requireAuth())
            .use(accessRequired(Node.can('revoke')))
            .effect(function* ({ input }) {
                const view = yield* MeshView
                return yield* view.revokeAdmission(input)
            })
    }

    @Implement(meshContract.describeAdmission)
    describeAdmission() {
        return (
            procedure(meshContract.describeAdmission)
                // A laptop that holds only a join token has no session yet; the token is the key it presents.
                .use(
                    accessPublic(
                        'redeeming a join token: the caller is not a member and has no session'
                    )
                )
                .effect(function* ({ input }) {
                    const view = yield* MeshView
                    return yield* view.describeAdmission(input)
                })
        )
    }
}
