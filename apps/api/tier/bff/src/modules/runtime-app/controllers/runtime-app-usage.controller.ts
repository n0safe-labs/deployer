import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { runtimeAppContract } from '@deployer/bff-contracts/modules/runtime-app'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { RuntimeAppUsageService } from '../services/runtime-app-usage.service'

const DELEGATED =
    'the BFF owns the runtime usage rows for the request tenant; authentication is re-checked here and the tenant comes from the request context'

/** `/runtime-app/usage`: tenant-scoped app usage and quota view. */
@Controller()
export class RuntimeAppUsageController {
    @Implement(runtimeAppContract.usage.get)
    get() {
        return procedure(runtimeAppContract.usage.get)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const usage = yield* RuntimeAppUsageService
                return yield* usage.get(input.query)
            })
    }
}
