import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessRequired, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { AccessReview } from '../access-review.access'
import {
    AccessReviewService,
    type AccessReviewActor,
} from '../services/access-review.service'

const review = bffContract.access.review

/** A review mutates who keeps access; the same guard the role editor uses for critical writes. */
const REVIEW_OPERATOR_ROLES = ['superAdmin', 'admin'] as const

/** The caller, read from the verified session so a body cannot claim to be someone else. */
function actorOf(auth: {
    requireAuth(): {
        user: {
            id: string
            name?: string | null
            email?: string | null
        }
    }
}): AccessReviewActor {
    const { user } = auth.requireAuth()
    return {
        id: user.id,
        label: user.name ?? user.email ?? user.id,
    }
}

/**
 * The Access review screen's surface.
 *
 * ── WHY EACH PROCEDURE DECLARES ITS OWN GATE ────────────────────────────────
 * Navigating the section, deciding a grant and exporting evidence are different powers. Reads use
 * `audit:read`; the export and every mutation use `audit:export` PLUS a platform administrator
 * role. Identity still re-enforces its own capability and rank checks on the actual revoke calls,
 * so the edge gate is the first of two, never the only one.
 *
 * ── WHY THE SERVICE IS `yield*`ed HERE ──────────────────────────────────────
 * The campaign tables are the BFF's own; there is no service contract to delegate to. The service
 * composes identity reads and writes, and the controller only maps the verified session into the
 * actor and forwards.
 */
@Controller()
export class AccessReviewController {
    @Implement(review.list)
    list() {
        return procedure(review.list)
            .use(requireAuth())
            .use(accessRequired(AccessReview.can('read')))
            .effect(function* ({ input }) {
                const reviews = yield* AccessReviewService
                return yield* reviews.list(input.query)
            })
    }

    @Implement(review.reviewers)
    reviewers() {
        return procedure(review.reviewers)
            .use(requireAuth())
            .use(accessRequired(AccessReview.can('read')))
            .effect(function* () {
                const reviews = yield* AccessReviewService
                return yield* reviews.reviewers()
            })
    }

    @Implement(review.get)
    get() {
        return procedure(review.get)
            .use(requireAuth())
            .use(accessRequired(AccessReview.can('read')))
            .effect(function* ({ input }) {
                const reviews = yield* AccessReviewService
                return yield* reviews.get(input.params.id)
            })
    }

    @Implement(review.create)
    create() {
        return procedure(review.create)
            .use(requireAuth())
            .use(requirePlatformRole([...REVIEW_OPERATOR_ROLES]))
            .use(accessRequired(AccessReview.can('export')))
            .effect(function* ({ context, input }) {
                const reviews = yield* AccessReviewService
                return yield* reviews.create(actorOf(context.auth), input)
            })
    }

    @Implement(review.start)
    start() {
        return procedure(review.start)
            .use(requireAuth())
            .use(requirePlatformRole([...REVIEW_OPERATOR_ROLES]))
            .use(accessRequired(AccessReview.can('export')))
            .effect(function* ({ context, input }) {
                const reviews = yield* AccessReviewService
                return yield* reviews.start(
                    actorOf(context.auth),
                    input.params.id
                )
            })
    }

    @Implement(review.decide)
    decide() {
        return procedure(review.decide)
            .use(requireAuth())
            .use(requirePlatformRole([...REVIEW_OPERATOR_ROLES]))
            .use(accessRequired(AccessReview.can('export')))
            .effect(function* ({ context, input }) {
                const reviews = yield* AccessReviewService
                return yield* reviews.decide(
                    actorOf(context.auth),
                    input.params.id,
                    input.params.itemId,
                    input.body
                )
            })
    }

    @Implement(review.complete)
    complete() {
        return procedure(review.complete)
            .use(requireAuth())
            .use(requirePlatformRole([...REVIEW_OPERATOR_ROLES]))
            .use(accessRequired(AccessReview.can('export')))
            .effect(function* ({ context, input }) {
                const reviews = yield* AccessReviewService
                return yield* reviews.complete(
                    actorOf(context.auth),
                    input.params.id
                )
            })
    }

    @Implement(review.retry)
    retry() {
        return procedure(review.retry)
            .use(requireAuth())
            .use(requirePlatformRole([...REVIEW_OPERATOR_ROLES]))
            .use(accessRequired(AccessReview.can('export')))
            .effect(function* ({ context, input }) {
                const reviews = yield* AccessReviewService
                return yield* reviews.retry(
                    actorOf(context.auth),
                    input.params.id
                )
            })
    }

    @Implement(review.cancel)
    cancel() {
        return procedure(review.cancel)
            .use(requireAuth())
            .use(requirePlatformRole([...REVIEW_OPERATOR_ROLES]))
            .use(accessRequired(AccessReview.can('export')))
            .effect(function* ({ context, input }) {
                const reviews = yield* AccessReviewService
                return yield* reviews.cancel(
                    actorOf(context.auth),
                    input.params.id
                )
            })
    }

    @Implement(review.reminders)
    reminders() {
        return procedure(review.reminders)
            .use(requireAuth())
            .use(accessRequired(AccessReview.can('read')))
            .effect(function* ({ input }) {
                const reviews = yield* AccessReviewService
                return yield* reviews.reminders(input.params.id)
            })
    }

    @Implement(review.remind)
    remind() {
        return procedure(review.remind)
            .use(requireAuth())
            .use(requirePlatformRole([...REVIEW_OPERATOR_ROLES]))
            .use(accessRequired(AccessReview.can('export')))
            .effect(function* ({ context, input }) {
                const reviews = yield* AccessReviewService
                return yield* reviews.remind(
                    actorOf(context.auth),
                    input.params.id,
                    input.body ?? {}
                )
            })
    }

    @Implement(review.export)
    export() {
        return procedure(review.export)
            .use(requireAuth())
            .use(requirePlatformRole([...REVIEW_OPERATOR_ROLES]))
            .use(accessRequired(AccessReview.can('export')))
            .effect(function* ({ input }) {
                const reviews = yield* AccessReviewService
                return yield* reviews.export(
                    input.params.id,
                    input.query.format
                )
            })
    }
}
