import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessRequired, procedure } from '@deployer/nest-effect'
import { projectContract } from '@deployer/project-contracts'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares'
import { actorFromContext } from '@deployer/shared/core/utils/actor.utils'

import { Project } from '@project/core/access/project.resources'

import { EnvironmentCloneService } from '../services/environment-clone/environment-clone.service'

/**
 * Environment clone with include flags (E03-B): `POST
 * /projects/{id}/environments/{environmentId}/clone-manifest`.
 *
 * Registration is the primary's (see `docs/feature-wave/E03-B-clone-notes.md`):
 * this controller is NOT yet in `project.module.ts`, and the contract is not
 * yet on the project router. Until both land the procedure is unreachable —
 * never faked.
 */
@Controller()
export class EnvironmentCloneController {
    @Implement(projectContract.cloneManifest)
    cloneManifest() {
        return procedure(projectContract.cloneManifest)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const clone = yield* EnvironmentCloneService
                return yield* clone.cloneManifest(
                    input.params.id,
                    actorFromContext(context).userId,
                    input.params.environmentId,
                    input.body
                )
            })
    }
}
