import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffRequestsContract } from '@deployer/bff-contracts/modules/requests'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { RequestsService } from '../services/requests.service'

const REQUESTS_ROLES = ['superAdmin', 'admin', 'operator'] as const

const DELEGATED =
    'the runtime owns the ingress log reader, the bounded event store and the aggregates; the BFF forwards the caller and re-checks the platform role'

/** `/requests` — platform-wide ingress traffic. Only an operator role may read it. */
@Controller()
export class RequestsController {
    @Implement(bffRequestsContract.get)
    get() {
        return procedure(bffRequestsContract.get)
            .use(requireAuth())
            .use(requirePlatformRole([...REQUESTS_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const requests = yield* RequestsService
                return yield* requests.screen(input.query)
            })
    }

    @Implement(bffRequestsContract.stream)
    stream() {
        return procedure(bffRequestsContract.stream)
            .use(requireAuth())
            .use(requirePlatformRole([...REQUESTS_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const requests = yield* RequestsService
                return yield* requests.stream(input.query ?? {})
            })
    }

    @Implement(bffRequestsContract.detail)
    detail() {
        return procedure(bffRequestsContract.detail)
            .use(requireAuth())
            .use(requirePlatformRole([...REQUESTS_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const requests = yield* RequestsService
                return yield* requests.detail(input.params.id)
            })
    }
}
