import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { runtimeAppContract } from '@deployer/bff-contracts/modules/runtime-app'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { RuntimeAppHealthService } from '../services/runtime-app-health.service'

const DELEGATED =
    'the BFF owns the runtime health reports for the request tenant; service ownership is re-checked here and the tenant comes from the request context'

/** `/runtime-app/health/history`: tenant-scoped app health report history. */
@Controller()
export class RuntimeAppHealthController {
    @Implement(runtimeAppContract.health.history)
    history() {
        return procedure(runtimeAppContract.health.history)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const health = yield* RuntimeAppHealthService
                return yield* health.history(input.query)
            })
    }
}
