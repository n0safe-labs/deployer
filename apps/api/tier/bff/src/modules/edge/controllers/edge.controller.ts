import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { edgeContract } from '@deployer/bff-contracts/modules/edge'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { EdgeService } from '../services/edge.service'

/** Edge-function configuration is platform-operator work. */
const EDGE_ROLES = ['superAdmin', 'admin', 'operator'] as const

const DELEGATED =
    'the runtime owns the definitions, version snapshots, provider call and deploy ledger; the BFF forwards the caller credentials and re-checks the platform role'

/**
 * `/edge`.
 *
 * The runtime is the authority for every rule and re-checks the platform role
 * and project access on the leg it receives. The BFF gates first so a
 * non-operator cannot even reach the service, then forwards the caller
 * unchanged. A typed `refused` deploy is passed through as a normal result.
 */
@Controller()
export class EdgeController {
    @Implement(edgeContract.list)
    list() {
        return procedure(edgeContract.list)
            .use(requireAuth())
            .use(requirePlatformRole([...EDGE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const edge = yield* EdgeService
                return yield* edge.list(input.query)
            })
    }

    @Implement(edgeContract.get)
    get() {
        return procedure(edgeContract.get)
            .use(requireAuth())
            .use(requirePlatformRole([...EDGE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const edge = yield* EdgeService
                return yield* edge.get(input.params.id)
            })
    }

    @Implement(edgeContract.create)
    create() {
        return procedure(edgeContract.create)
            .use(requireAuth())
            .use(requirePlatformRole([...EDGE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const edge = yield* EdgeService
                return yield* edge.create(input)
            })
    }

    @Implement(edgeContract.update)
    update() {
        return procedure(edgeContract.update)
            .use(requireAuth())
            .use(requirePlatformRole([...EDGE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const edge = yield* EdgeService
                return yield* edge.update(input.params.id, input.body)
            })
    }

    @Implement(edgeContract.delete)
    delete() {
        return procedure(edgeContract.delete)
            .use(requireAuth())
            .use(requirePlatformRole([...EDGE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const edge = yield* EdgeService
                return yield* edge.remove(input.params.id)
            })
    }

    @Implement(edgeContract.versions)
    versions() {
        return procedure(edgeContract.versions)
            .use(requireAuth())
            .use(requirePlatformRole([...EDGE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const edge = yield* EdgeService
                return yield* edge.versions(input.params.id)
            })
    }

    @Implement(edgeContract.deploy)
    deploy() {
        return procedure(edgeContract.deploy)
            .use(requireAuth())
            .use(requirePlatformRole([...EDGE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const edge = yield* EdgeService
                return yield* edge.deploy(input.params.id)
            })
    }

    @Implement(edgeContract.rollback)
    rollback() {
        return procedure(edgeContract.rollback)
            .use(requireAuth())
            .use(requirePlatformRole([...EDGE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const edge = yield* EdgeService
                return yield* edge.rollback(input.params.id, input.body.version)
            })
    }

    @Implement(edgeContract.deployments)
    deployments() {
        return procedure(edgeContract.deployments)
            .use(requireAuth())
            .use(requirePlatformRole([...EDGE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const edge = yield* EdgeService
                return yield* edge.deployments(
                    input.params.id,
                    input.query.limit
                )
            })
    }
}
