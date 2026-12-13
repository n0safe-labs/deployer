import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import { meteringContract } from '@deployer/runtime-contracts'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { MeteringReadService } from '../services/metering-read.service'

const READ_REASON =
    'the runtime serves the caller only the metering buckets its own project scope resolved'

/** Metering reads: the runtime owns the samples, the BFF composes the screens. */
@Controller()
export class MeteringController {
    @Implement(meteringContract.get)
    get() {
        return procedure(meteringContract.get)
            .use(requireAuth())
            .use(accessDelegated(READ_REASON))
            .effect(function* ({ input }) {
                const metering = yield* MeteringReadService
                return yield* metering.read(input.query)
            })
    }
}
