import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessRequired, procedure } from '@deployer/nest-effect'
import { manifestContract } from '@deployer/project-contracts'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { Project } from '@project/core/access/project.resources'

import { ComposeReviewService } from '../services/compose-review.service'

/**
 * The compose review of one service.
 *
 * `get`/`plan` need `read`; `apply` needs `write` because it moves the baseline
 * the release gate trusts. The rules live in `ComposeReviewService`; the
 * runtime queue worker is the enforcement point, not these buttons.
 */
@Controller()
export class ComposeReviewController {
    @Implement(manifestContract.composeReview.get)
    get() {
        return procedure(manifestContract.composeReview.get)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('read').on(input.params.projectId)
                )
            )
            .effect(function* ({ input }) {
                const reviews = yield* ComposeReviewService
                return yield* reviews.read(
                    input.params.projectId,
                    input.params.serviceId
                )
            })
    }

    @Implement(manifestContract.composeReview.plan)
    plan() {
        return procedure(manifestContract.composeReview.plan)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.projectId)
                )
            )
            .effect(function* ({ input }) {
                const reviews = yield* ComposeReviewService
                return yield* reviews.plan(
                    input.params.projectId,
                    input.params.serviceId,
                    input.body
                )
            })
    }

    @Implement(manifestContract.composeReview.apply)
    apply() {
        return procedure(manifestContract.composeReview.apply)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('write').on(input.params.projectId)
                )
            )
            .effect(function* ({ input, context }) {
                const reviews = yield* ComposeReviewService
                const { user } = context.auth.requireAuth()
                const reviewedBy =
                    user.name.trim() !== ''
                        ? user.name
                        : user.email.trim() !== ''
                          ? user.email
                          : user.id
                return yield* reviews.apply(
                    input.params.projectId,
                    input.params.serviceId,
                    input.body,
                    reviewedBy
                )
            })
    }
}
