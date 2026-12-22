import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffFailoverExecutionContract } from '@deployer/bff-contracts/modules/failover-execution/contract'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { FailoverExecutionService } from '../failover-execution.service'

const CLUSTER_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator'] as const

const READ_DELEGATED =
    'the fleet service owns failover execution/drill rows, derives tenant scope and actor from the authenticated context, enforces platform cluster read, and answers refusals/conflicts; the BFF forwards credentials and inputs unchanged'

const WRITE_DELEGATED =
    'the fleet service owns failover execution/drill rows, derives tenant scope and actor from the authenticated context, enforces the cluster operator role, and persists audit/refusals/rollbacks; the BFF forwards credentials and inputs unchanged'

/**
 * H09 F1 BFF forwarding surface.
 *
 * Every handler has exactly one access middleware (`accessDelegated`), an
 * authenticated session, and mutations re-check the cluster operator role
 * ceiling before forwarding to the fleet service. Inputs are forwarded
 * unchanged; no actor/organization ids are accepted from the caller.
 */
@Controller()
export class FailoverExecutionController {
    @Implement(bffFailoverExecutionContract.create)
    create() {
        return procedure(bffFailoverExecutionContract.create)
            .use(requireAuth())
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* FailoverExecutionService
                return yield* service.create(input)
            })
    }

    @Implement(bffFailoverExecutionContract.start)
    start() {
        return procedure(bffFailoverExecutionContract.start)
            .use(requireAuth())
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* FailoverExecutionService
                return yield* service.start(input)
            })
    }

    @Implement(bffFailoverExecutionContract.resume)
    resume() {
        return procedure(bffFailoverExecutionContract.resume)
            .use(requireAuth())
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* FailoverExecutionService
                return yield* service.resume(input)
            })
    }

    @Implement(bffFailoverExecutionContract.rollback)
    rollback() {
        return procedure(bffFailoverExecutionContract.rollback)
            .use(requireAuth())
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* FailoverExecutionService
                return yield* service.rollback(input)
            })
    }

    @Implement(bffFailoverExecutionContract.list)
    list() {
        return procedure(bffFailoverExecutionContract.list)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* FailoverExecutionService
                return yield* service.list(input.query ?? {})
            })
    }

    @Implement(bffFailoverExecutionContract.get)
    get() {
        return procedure(bffFailoverExecutionContract.get)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* FailoverExecutionService
                return yield* service.get(input.query.executionId)
            })
    }

    @Implement(bffFailoverExecutionContract.createDrill)
    createDrill() {
        return procedure(bffFailoverExecutionContract.createDrill)
            .use(requireAuth())
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* FailoverExecutionService
                return yield* service.createDrill(input)
            })
    }

    @Implement(bffFailoverExecutionContract.runDrill)
    runDrill() {
        return procedure(bffFailoverExecutionContract.runDrill)
            .use(requireAuth())
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* FailoverExecutionService
                return yield* service.runDrill(input)
            })
    }

    @Implement(bffFailoverExecutionContract.listDrills)
    listDrills() {
        return procedure(bffFailoverExecutionContract.listDrills)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* FailoverExecutionService
                return yield* service.listDrills(input.query ?? {})
            })
    }

    @Implement(bffFailoverExecutionContract.getDrill)
    getDrill() {
        return procedure(bffFailoverExecutionContract.getDrill)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* FailoverExecutionService
                return yield* service.getDrill(input.query.drillId)
            })
    }
}
