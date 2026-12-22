import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffSafeFaultDrillsContract } from '@deployer/bff-contracts/modules/game-day-drills/contract'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { GameDayDrillsService } from '../game-day-drills.service'

const CLUSTER_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator'] as const

const READ_DELEGATED =
    'the fleet service owns safe-fault game day drill rows and reports, scopes reads to the caller tenant, and derives actor from the authenticated context; the BFF forwards credentials and inputs unchanged'

const WRITE_DELEGATED =
    'the fleet service owns safe-fault game day drill execution and preconditions, enforces the cluster operator role, scopes writes to the caller tenant, and derives actor from the authenticated context; the BFF forwards credentials and inputs unchanged'

/**
 * I06 F4 BFF forwarding surface.
 *
 * Every handler has exactly one access middleware (`accessDelegated`), an
 * authenticated session, and mutations re-check the cluster operator role
 * ceiling before forwarding to the fleet service. Inputs are forwarded
 * unchanged; no actor/organization ids are accepted from the caller.
 */
@Controller()
export class GameDayDrillsController {
    @Implement(bffSafeFaultDrillsContract.catalogue)
    catalogue() {
        return procedure(bffSafeFaultDrillsContract.catalogue)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* () {
                const service = yield* GameDayDrillsService
                return yield* service.catalogue()
            })
    }

    @Implement(bffSafeFaultDrillsContract.create)
    create() {
        return procedure(bffSafeFaultDrillsContract.create)
            .use(requireAuth())
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* GameDayDrillsService
                return yield* service.create(input)
            })
    }

    @Implement(bffSafeFaultDrillsContract.start)
    start() {
        return procedure(bffSafeFaultDrillsContract.start)
            .use(requireAuth())
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* GameDayDrillsService
                return yield* service.start(input)
            })
    }

    @Implement(bffSafeFaultDrillsContract.abort)
    abort() {
        return procedure(bffSafeFaultDrillsContract.abort)
            .use(requireAuth())
            .use(requirePlatformRole([...CLUSTER_OPERATOR_ROLES]))
            .use(accessDelegated(WRITE_DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* GameDayDrillsService
                return yield* service.abort(input)
            })
    }

    @Implement(bffSafeFaultDrillsContract.get)
    get() {
        return procedure(bffSafeFaultDrillsContract.get)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* GameDayDrillsService
                return yield* service.get(input.query.drillId)
            })
    }

    @Implement(bffSafeFaultDrillsContract.list)
    list() {
        return procedure(bffSafeFaultDrillsContract.list)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* GameDayDrillsService
                return yield* service.list(input.query ?? {})
            })
    }

    @Implement(bffSafeFaultDrillsContract.report)
    report() {
        return procedure(bffSafeFaultDrillsContract.report)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* GameDayDrillsService
                return yield* service.report(input.query.drillId)
            })
    }
}
