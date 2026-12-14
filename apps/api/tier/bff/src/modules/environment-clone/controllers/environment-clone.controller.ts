import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { environmentsCloneContract } from '@deployer/bff-contracts/modules/environments-clone'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { EnvironmentCloneService } from '../services/environment-clone.service'

const DELEGATED =
    'the project service owns the clone: it proves admin on the project, refuses a missing source environment and a taken target name with typed codes, copies only the selected parts, and answers with the copied/skipped manifest. The BFF forwards the caller credentials and decides nothing'

/**
 * Environment clone with include flags (E03-B), mounted for the service
 * settings page. Access is delegated: the project service's typed refusals
 * reach the caller unchanged.
 */
@Controller()
export class EnvironmentCloneController {
    @Implement(environmentsCloneContract.cloneManifest)
    cloneManifest() {
        return procedure(environmentsCloneContract.cloneManifest)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const clone = yield* EnvironmentCloneService
                return yield* clone.cloneManifest(
                    input.params.projectId,
                    input.params.environmentId,
                    input.body
                )
            })
    }
}
