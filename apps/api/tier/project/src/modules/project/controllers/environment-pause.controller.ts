import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessRequired, procedure } from '@deployer/nest-effect'
import { projectContract } from '@deployer/project-contracts'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares'

import { Project } from '@project/core/access/project.resources'
import { actorFromContext } from '@deployer/shared/core/utils/actor.utils'

import { EnvironmentPauseService } from '../services/environment-pause/environment-pause.service'

/**
 * Environment pause / resume (E03) — `pause`, `resume`, `getState` on
 * `/projects/{id}/environments/{environmentId}`.
 *
 * Every procedure carries `requireAuth()` and exactly one access
 * middleware: writes need project `write` (the service narrows further to
 * admin access), the read needs project `read`. Rules, the typed state
 * conflicts and the audit live in `EnvironmentPauseService`; this
 * controller only binds the contract to it.
 */
@Controller()
export class EnvironmentPauseController {
    @Implement(projectContract.pauseEnvironment)
    pause() {
        return procedure(projectContract.pauseEnvironment)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const pause = yield* EnvironmentPauseService
                return yield* pause.pause(
                    input.params.id,
                    input.params.environmentId,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(projectContract.resumeEnvironment)
    resume() {
        return procedure(projectContract.resumeEnvironment)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const pause = yield* EnvironmentPauseService
                return yield* pause.resume(
                    input.params.id,
                    input.params.environmentId,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(projectContract.getEnvironmentPauseState)
    getState() {
        return procedure(projectContract.getEnvironmentPauseState)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('read').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const pause = yield* EnvironmentPauseService
                return yield* pause.getState(
                    input.params.id,
                    input.params.environmentId,
                    actorFromContext(context).userId
                )
            })
    }
}
