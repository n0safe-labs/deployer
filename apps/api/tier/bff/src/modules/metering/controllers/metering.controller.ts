import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { MeteringService } from '../services/metering.service'

const DELEGATED =
    'the runtime and project services decide what this caller may read; the BFF forwards the credentials'

/** Metering: measured consumption and the project quota editor (platform admins). */
@Controller()
export class MeteringController {
    @Implement(bffContract.metering.get)
    get() {
        return procedure(bffContract.metering.get)
            .use(requireAuth())
            .use(requirePlatformRole(['superAdmin', 'admin', 'operator']))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const metering = yield* MeteringService
                return yield* metering.screen(input.query.range)
            })
    }

    @Implement(bffContract.metering.quotaUpdate)
    quotaUpdate() {
        return procedure(bffContract.metering.quotaUpdate)
            .use(requireAuth())
            .use(requirePlatformRole(['superAdmin', 'admin', 'operator']))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const metering = yield* MeteringService
                return yield* metering.updateQuota(input)
            })
    }
}
