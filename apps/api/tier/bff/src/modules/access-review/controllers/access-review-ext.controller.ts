import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessReviewExtensionContract } from '@deployer/bff-contracts/modules/access-review/access-review'
import { accessPublic, accessRequired, procedure } from '@deployer/nest-effect'
import {
    publicAccess,
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { AccessReview } from '../access-review.access'
import { AccessReviewExtensionService } from '../services/access-review-extension.service'

import type { AccessReviewActor } from '../services/access-review.service'

const contract = accessReviewExtensionContract
const REVIEW_OPERATOR_ROLES = ['superAdmin', 'admin'] as const
const REVIEWER_TOKEN_PUBLIC =
    'the scoped assignment token in the request body is the credential; the reviewer must still be a live organization member with reviewer capability'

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
 * H10 F2 access-review extension surface.
 *
 * Admin procedures require an authenticated session + platform admin role +
 * `audit:export` (one access middleware). Public reviewer-token procedures use
 * `publicAccess()` + `accessPublic()` and verify the hashed assignment token,
 * expiry/revocation, campaign binding and live organization membership inside
 * the service. Tenant scope is always derived from the active session or the
 * token's campaign, never from caller-supplied ids.
 */
@Controller()
export class AccessReviewExtController {
    @Implement(contract.reminderSettings.get)
    getReminderSettings() {
        return procedure(contract.reminderSettings.get)
            .use(requireAuth())
            .use(requirePlatformRole([...REVIEW_OPERATOR_ROLES]))
            .use(accessRequired(AccessReview.can('export')))
            .effect(function* () {
                const service = yield* AccessReviewExtensionService
                return yield* service.getReminderSettings()
            })
    }

    @Implement(contract.reminderSettings.update)
    updateReminderSettings() {
        return procedure(contract.reminderSettings.update)
            .use(requireAuth())
            .use(requirePlatformRole([...REVIEW_OPERATOR_ROLES]))
            .use(accessRequired(AccessReview.can('export')))
            .effect(function* ({ context, input }) {
                const service = yield* AccessReviewExtensionService
                return yield* service.updateReminderSettings(
                    actorOf(context.auth),
                    input.body
                )
            })
    }

    @Implement(contract.assignments.list)
    listAssignments() {
        return procedure(contract.assignments.list)
            .use(requireAuth())
            .use(requirePlatformRole([...REVIEW_OPERATOR_ROLES]))
            .use(accessRequired(AccessReview.can('export')))
            .effect(function* ({ input }) {
                const service = yield* AccessReviewExtensionService
                return yield* service.listAssignments(input.params.id)
            })
    }

    @Implement(contract.assignments.create)
    createAssignment() {
        return procedure(contract.assignments.create)
            .use(requireAuth())
            .use(requirePlatformRole([...REVIEW_OPERATOR_ROLES]))
            .use(accessRequired(AccessReview.can('export')))
            .effect(function* ({ context, input }) {
                const service = yield* AccessReviewExtensionService
                return yield* service.createAssignment(
                    actorOf(context.auth),
                    input.params.id,
                    input.body
                )
            })
    }

    @Implement(contract.assignments.revoke)
    revokeAssignment() {
        return procedure(contract.assignments.revoke)
            .use(requireAuth())
            .use(requirePlatformRole([...REVIEW_OPERATOR_ROLES]))
            .use(accessRequired(AccessReview.can('export')))
            .effect(function* ({ context, input }) {
                const service = yield* AccessReviewExtensionService
                return yield* service.revokeAssignment(
                    actorOf(context.auth),
                    input.params.id,
                    input.params.assignmentId
                )
            })
    }

    @Implement(contract.reviewerAccess.session)
    reviewerSession() {
        return procedure(contract.reviewerAccess.session)
            .use(publicAccess())
            .use(accessPublic(REVIEWER_TOKEN_PUBLIC))
            .effect(function* ({ input }) {
                const service = yield* AccessReviewExtensionService
                return yield* service.reviewerSession(input.token)
            })
    }

    @Implement(contract.reviewerAccess.decide)
    reviewerDecide() {
        return procedure(contract.reviewerAccess.decide)
            .use(publicAccess())
            .use(accessPublic(REVIEWER_TOKEN_PUBLIC))
            .effect(function* ({ input }) {
                const service = yield* AccessReviewExtensionService
                return yield* service.reviewerDecide(
                    input.body.token,
                    input.params.id,
                    input.params.itemId,
                    {
                        decision: input.body.decision,
                        note: input.body.note,
                    }
                )
            })
    }
}
