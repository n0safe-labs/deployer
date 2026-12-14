import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { environmentsPauseContract } from '@deployer/bff-contracts/modules/environments-pause'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { BffEnvironmentPauseService } from '../services/environment-pause.service'

const DELEGATED =
    'the project service decides who may pause or resume an environment (project admin access, enforced there); the BFF forwards the caller claim and holds no rule of its own'

/**
 * Environment pause/resume at the edge (E03) —
 * `/projects/{projectId}/environments/{environmentId}/pause|resume`.
 *
 * Authenticated session, one delegated access middleware per procedure:
 * the project tier's own `accessRequired` + service-level admin check is
 * the policy, forwarded with the caller's credentials.
 */
@Controller()
export class EnvironmentPauseController {
    @Implement(environmentsPauseContract.pause)
    pause() {
        return procedure(environmentsPauseContract.pause)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const pause = yield* BffEnvironmentPauseService
                return yield* pause.pause(
                    input.params.projectId,
                    input.params.environmentId
                )
            })
    }

    @Implement(environmentsPauseContract.resume)
    resume() {
        return procedure(environmentsPauseContract.resume)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const pause = yield* BffEnvironmentPauseService
                return yield* pause.resume(
                    input.params.projectId,
                    input.params.environmentId
                )
            })
    }

    @Implement(environmentsPauseContract.getState)
    getState() {
        return procedure(environmentsPauseContract.getState)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const pause = yield* BffEnvironmentPauseService
                return yield* pause.getState(
                    input.params.projectId,
                    input.params.environmentId
                )
            })
    }
}
