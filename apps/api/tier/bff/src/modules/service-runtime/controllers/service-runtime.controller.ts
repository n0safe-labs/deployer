import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@/core/modules/auth/orpc/middlewares'

import { ServiceRuntimeService } from '../services/service-runtime.service'

const DELEGATED =
    'the project service decides what this caller may see or change; the BFF forwards the credentials'

const contract = bffContract.serviceRuntime

/** The service Runtime tab: desired config, live placement, save and scale. */
@Controller()
export class ServiceRuntimeController {
    @Implement(contract.overview)
    overview() {
        return procedure(contract.overview)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const runtime = yield* ServiceRuntimeService
                return yield* runtime.overview(input.params.serviceId)
            })
    }

    @Implement(contract.placement)
    placement() {
        return procedure(contract.placement)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const runtime = yield* ServiceRuntimeService
                return yield* runtime.placement(input.params.serviceId)
            })
    }

    @Implement(contract.save)
    save() {
        return procedure(contract.save)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const runtime = yield* ServiceRuntimeService
                return yield* runtime.save(
                    input.params.serviceId,
                    input.body ?? {}
                )
            })
    }

    @Implement(contract.scale)
    scale() {
        return procedure(contract.scale)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const runtime = yield* ServiceRuntimeService
                return yield* runtime.scale(
                    input.params.serviceId,
                    input.body.replicas
                )
            })
    }
}
