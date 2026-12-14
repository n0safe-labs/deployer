import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { ReleaseSetService } from '../services/release-set.service'

const RUNTIME_REASON =
    'svc-runtime decides which services a set may release, in which waves, and whether a member can be rolled back; the BFF forwards the caller’s credentials and never re-implements the rule'

/**
 * Multi-service release sets: start one, read it, list them, roll one back.
 *
 * The controller only binds the contract. Group expansion, the rollback walk and
 * the aggregate verdict live in `ReleaseSetService`, and every access decision
 * stays with the runtime (and the project service, for a group read).
 */
@Controller()
export class ReleaseSetController {
    @Implement(bffContract.releases.createSet)
    createSet() {
        return procedure(bffContract.releases.createSet)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ input }) {
                const releaseSets = yield* ReleaseSetService
                return yield* releaseSets.create(input)
            })
    }

    @Implement(bffContract.releases.getSet)
    getSet() {
        return procedure(bffContract.releases.getSet)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ input }) {
                const releaseSets = yield* ReleaseSetService
                return yield* releaseSets.get(input.params.releaseSetId)
            })
    }

    @Implement(bffContract.releases.listSets)
    listSets() {
        return procedure(bffContract.releases.listSets)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ input }) {
                const releaseSets = yield* ReleaseSetService
                return yield* releaseSets.list(input.query)
            })
    }

    @Implement(bffContract.releases.rollbackSet)
    rollbackSet() {
        return procedure(bffContract.releases.rollbackSet)
            .use(requireAuth())
            .use(accessDelegated(RUNTIME_REASON))
            .effect(function* ({ input }) {
                const releaseSets = yield* ReleaseSetService
                return yield* releaseSets.rollback(
                    input.params.releaseSetId,
                    input.body?.reason
                )
            })
    }
}
