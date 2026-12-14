import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { platformStatusContract } from '@deployer/bff-contracts/modules/health'
import { accessPublic, procedure } from '@deployer/nest-effect'

import { publicAccess } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import {
    PlatformHealthService,
    toPlatformStatus,
} from '../services/platform-health.service'

/**
 * The public platform status: liveness plus build identity, only.
 *
 * `PlatformHealthService.getHealth()` supplies the state; the answer is the
 * four-field projection, so `services`, `ingress`, `engine`, `mode` and
 * `artifacts` are unreachable anonymously. The full roll-up stays on the
 * authenticated `platform.health` procedure.
 */
@Controller()
export class PlatformStatusController {
    @Implement(platformStatusContract)
    status() {
        return procedure(platformStatusContract)
            .use(publicAccess())
            .use(
                accessPublic(
                    'an uptime probe has no session; this answer carries only liveness and build identity'
                )
            )
            .effect(function* () {
                const health = yield* PlatformHealthService
                const view = yield* health.getHealth()
                return toPlatformStatus(view)
            })
    }
}
