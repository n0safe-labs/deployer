import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { groupAccessContract } from '@deployer/bff-contracts/modules/group-access'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { ProjectReadsPort } from '@/clients/service-clients.clients.port'

const DELEGATED =
    'the project service owns the grants, the inherited effective role and the role ladder; the BFF forwards the credentials'

const contract = groupAccessContract

/**
 * A group's grants and effective access.
 *
 * The project service decides who may read or change a grant; this controller only
 * forwards the caller's credentials and returns the service's own shapes.
 */
@Controller()
export class GroupAccessController {
    @Implement(contract.list)
    list() {
        return procedure(contract.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.groupAccess.list({
                    params: { groupId: input.params.groupId },
                })
            })
    }

    @Implement(contract.create)
    create() {
        return procedure(contract.create)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.groupAccess.create(input)
            })
    }

    @Implement(contract.update)
    update() {
        return procedure(contract.update)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.groupAccess.update({
                    params: input.params,
                    body: input.body,
                })
            })
    }

    @Implement(contract.remove)
    remove() {
        return procedure(contract.remove)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.groupAccess.remove({
                    params: input.params,
                })
            })
    }

    @Implement(contract.effective)
    effective() {
        return procedure(contract.effective)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.groupAccess.effective({
                    params: input.params,
                    query: input.query,
                })
            })
    }
}
