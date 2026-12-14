import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { ServiceHealthService } from '../services/service-health.service'

const DELEGATED =
    'the project service decides whether this caller may read the service, and the runtime decides what it may observe; the BFF forwards the credentials'

/**
 * The service Health and Components tabs.
 *
 * Access is delegated: a service the caller cannot read is a 404 from the project service, and
 * the runtime's own gate decides whether the containers may be observed. The BFF re-implements
 * neither.
 */
@Controller()
export class ServiceHealthController {
    @Implement(bffContract.serviceHealth.health)
    health() {
        return procedure(bffContract.serviceHealth.health)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const health = yield* ServiceHealthService
                return yield* health.health(input.params.serviceId)
            })
    }

    @Implement(bffContract.serviceHealth.components)
    components() {
        return procedure(bffContract.serviceHealth.components)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const health = yield* ServiceHealthService
                return yield* health.components(input.params.serviceId)
            })
    }
}
