import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffEnvironmentsMatrixContract } from '@deployer/bff-contracts/modules/environments-matrix'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { EnvironmentMatrixService } from '../services/environment-matrix.service'

const DELEGATED =
    'the project service owns the environment override matrix: it proves read for the view and manage for writes, refuses an environment of another project and a variable key with no project default with typed codes, validates replica bounds, and masks secret values. The BFF forwards the caller credentials and never logs a matrix value'

/**
 * The environment override matrix, mounted for the variables surface.
 *
 * Access is delegated on every procedure: the project service decides who
 * may read the matrix and who may write a default or an override, and its
 * typed refusals (environment mismatch, key not inherited, replica range)
 * reach the caller unchanged.
 */
@Controller()
export class EnvironmentMatrixController {
    @Implement(bffEnvironmentsMatrixContract.get)
    get() {
        return procedure(bffEnvironmentsMatrixContract.get)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const matrix = yield* EnvironmentMatrixService
                return yield* matrix.getMatrix(input.params.projectId)
            })
    }

    @Implement(bffEnvironmentsMatrixContract.setDefault)
    setDefault() {
        return procedure(bffEnvironmentsMatrixContract.setDefault)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const matrix = yield* EnvironmentMatrixService
                return yield* matrix.setDefault(
                    input.params.projectId,
                    input.body
                )
            })
    }

    @Implement(bffEnvironmentsMatrixContract.setOverride)
    setOverride() {
        return procedure(bffEnvironmentsMatrixContract.setOverride)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const matrix = yield* EnvironmentMatrixService
                return yield* matrix.setOverride(
                    input.params.projectId,
                    input.body
                )
            })
    }

    @Implement(bffEnvironmentsMatrixContract.clearOverride)
    clearOverride() {
        return procedure(bffEnvironmentsMatrixContract.clearOverride)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const matrix = yield* EnvironmentMatrixService
                return yield* matrix.clearOverride(
                    input.params.projectId,
                    input.body
                )
            })
    }
}
