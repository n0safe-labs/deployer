import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requestsContract } from '@deployer/runtime-contracts/modules/requests'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares'

import { RequestsReadService } from '../services/requests-read.service'

const REQUESTS_ROLES = ['superAdmin', 'admin', 'operator'] as const

const DELEGATED =
    'the runtime owns the ingress log reader and the bounded event store; the BFF forwards the caller and re-checks the platform role'

/**
 * Request analytics for the platform administrators.
 *
 * Access logs contain every host's traffic and client addresses, so this is an
 * operator surface, not a project-scoped one. The runtime reads the REAL ingress
 * container log; an ingress without JSON access logs returns `configured: false`
 * with the prerequisite reason instead of a fabricated empty result.
 */
@Controller()
export class RequestsController {
    @Implement(requestsContract.get)
    get() {
        return procedure(requestsContract.get)
            .use(requireAuth())
            .use(requirePlatformRole([...REQUESTS_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const requests = yield* RequestsReadService
                return yield* requests.read(input.query)
            })
    }
}
