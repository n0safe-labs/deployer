import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { environmentsDiffContract } from '@deployer/bff-contracts/modules/environments-diff'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { EnvironmentDiffService } from '../services/environment-diff.service'

const DELEGATED =
    'the project service proves read on the project for both environments, both variable lists and the service links behind the diff; secret values never leave it (the list carries null for secrets). The BFF composes those reads and decides nothing itself'

/**
 * Environment divergence diff (E03-B): `GET
 * /projects/{projectId}/environments/diff?leftId=&rightId=`.
 *
 * Sections the project service could not answer are reported in
 * `unavailable`, never as equal.
 */
@Controller()
export class EnvironmentDiffController {
    @Implement(environmentsDiffContract.diff)
    diff() {
        return procedure(environmentsDiffContract.diff)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const diff = yield* EnvironmentDiffService
                return yield* diff.diff(
                    input.params.projectId,
                    input.query.leftId,
                    input.query.rightId
                )
            })
    }
}
