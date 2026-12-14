import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { MeshViewService } from '../services/mesh-view.service'

/**
 * The mesh screens: this node's status, the peers, the live topology and a resource lookup.
 *
 * Every procedure delegates access: the fleet service owns the agent and enforces
 * `Mesh.can('read')`, and the BFF only forwards the caller's credentials. Nothing is
 * re-implemented here, which is why one access sentence serves all four.
 */
@Controller()
export class MeshViewController {
    @Implement(bffContract.mesh.local)
    local() {
        return procedure(bffContract.mesh.local)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet service decides what this caller may read; the BFF forwards the credentials'
                )
            )
            .effect(function* () {
                const view = yield* MeshViewService
                return yield* view.local()
            })
    }

    @Implement(bffContract.mesh.peers)
    peers() {
        return procedure(bffContract.mesh.peers)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet service decides what this caller may read; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const view = yield* MeshViewService
                return yield* view.peers(input.query ?? {})
            })
    }

    @Implement(bffContract.mesh.topologyStream)
    topologyStream() {
        return procedure(bffContract.mesh.topologyStream)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet service decides what this caller may read; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const view = yield* MeshViewService
                return yield* view.topologyStream(input.query ?? {})
            })
    }

    @Implement(bffContract.mesh.lookup)
    lookup() {
        return procedure(bffContract.mesh.lookup)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the fleet service decides what this caller may read; the BFF forwards the credentials'
                )
            )
            .effect(function* ({ input }) {
                const view = yield* MeshViewService
                return yield* view.lookup(input)
            })
    }
}
