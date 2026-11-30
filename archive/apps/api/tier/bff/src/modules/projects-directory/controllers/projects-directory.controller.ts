import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffProjectDirectoryContract } from '@deployer/bff-contracts'
import { procedure } from '@deployer/nest-effect'

import { requireAuth } from '@/core/modules/auth/orpc/middlewares'

import { ProjectsDirectoryService } from '../services/projects-directory.service'

/**
 * The projects screen — the reference filter module.
 *
 * The controller does three things and nothing else: bind the screen contract,
 * require a session (the operator's membership is what the project service
 * enforces, but a screen still needs a caller), and hand the screen input to
 * the read service. The filter translation lives in the service; SQL lives in
 * the project service's repository.
 */
@Controller('bff')
export class ProjectsDirectoryController {
    @Implement(bffProjectDirectoryContract)
    list() {
        return procedure(bffProjectDirectoryContract)
            .use(requireAuth())
            .effect(function* ({ input }) {
                const directory = yield* ProjectsDirectoryService
                return yield* directory.list(input.query)
            })
    }
}
