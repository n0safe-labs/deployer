import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessRequired, procedure } from '@deployer/nest-effect'
import { projectContract } from '@deployer/project-contracts'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares'

import { Project } from '@project/core/access/project.resources'
import { actorFromContext } from '@deployer/shared/core/utils/actor.utils'

import { EnvironmentMatrixService } from '../services/environment-matrix/environment-matrix.service'

/**
 * The environment override matrix (E03-C): one project default per key,
 * per-environment overrides, inherit vs stored stated per cell.
 *
 * The service owns every rule (environment ownership, key inheritance,
 * replica ranges, secret masking); this controller only authenticates,
 * asserts the project capability, and delegates. Registration on
 * `ProjectDomainModule` is the primary's wiring (see
 * `docs/feature-wave/E03-C-matrix-notes.md`).
 */
@Controller()
export class EnvironmentMatrixController {
    @Implement(projectContract.getEnvironmentMatrix)
    getEnvironmentMatrix() {
        return procedure(projectContract.getEnvironmentMatrix)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('read').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const matrix = yield* EnvironmentMatrixService
                return yield* matrix.getMatrix(
                    input.params.id,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(projectContract.setEnvironmentMatrixDefault)
    setEnvironmentMatrixDefault() {
        return procedure(projectContract.setEnvironmentMatrixDefault)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const matrix = yield* EnvironmentMatrixService
                return yield* matrix.setDefault(
                    input.params.id,
                    actorFromContext(context).userId,
                    input.body
                )
            })
    }

    @Implement(projectContract.setEnvironmentMatrixOverride)
    setEnvironmentMatrixOverride() {
        return procedure(projectContract.setEnvironmentMatrixOverride)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const matrix = yield* EnvironmentMatrixService
                return yield* matrix.setOverride(
                    input.params.id,
                    actorFromContext(context).userId,
                    input.body
                )
            })
    }

    @Implement(projectContract.clearEnvironmentMatrixOverride)
    clearEnvironmentMatrixOverride() {
        return procedure(projectContract.clearEnvironmentMatrixOverride)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const matrix = yield* EnvironmentMatrixService
                return yield* matrix.clearOverride(
                    input.params.id,
                    actorFromContext(context).userId,
                    input.body
                )
            })
    }
}
