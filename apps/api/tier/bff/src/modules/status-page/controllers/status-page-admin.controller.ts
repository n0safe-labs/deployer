import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { statusPageAdminContract } from '@deployer/bff-contracts/modules/status-page-admin/status-page-admin'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { StatusPageAdminService } from '../services/status-page-admin.service'

const contract = statusPageAdminContract

const ADMIN_REASON =
    'status-page subscriber administration reads and mutates subscribers of a root group in the caller’s own project tree; the service proves the root belongs to that tree and the page belongs to the active organization, and every answer is redacted'

/**
 * Status-page subscriber administration (H10 F3).
 *
 * Every procedure declares exactly one access middleware (`accessDelegated`),
 * requires an authenticated session, and passes the caller's rootId to the
 * service which verifies it through `ProjectReadsPort` (the same tree check as
 * the existing incident admin surface). Subscriber ids are always scoped to
 * the resolved page; another page or tenant answers 404.
 */
@Controller()
export class StatusPageAdminController {
    @Implement(contract.subscribersList)
    subscribersList() {
        return procedure(contract.subscribersList)
            .use(requireAuth())
            .use(accessDelegated(ADMIN_REASON))
            .effect(function* ({ input }) {
                const admin = yield* StatusPageAdminService
                return yield* admin.listSubscribers(input.query)
            })
    }

    @Implement(contract.subscriberGet)
    subscriberGet() {
        return procedure(contract.subscriberGet)
            .use(requireAuth())
            .use(accessDelegated(ADMIN_REASON))
            .effect(function* ({ input }) {
                const admin = yield* StatusPageAdminService
                return yield* admin.getSubscriber(
                    input.query.rootId,
                    input.params.subscriberId
                )
            })
    }

    @Implement(contract.subscriberVerify)
    subscriberVerify() {
        return procedure(contract.subscriberVerify)
            .use(requireAuth())
            .use(accessDelegated(ADMIN_REASON))
            .effect(function* ({ context, input }) {
                const admin = yield* StatusPageAdminService
                const { user } = context.auth.requireAuth()
                return yield* admin.verifySubscriber(
                    input.body.rootId,
                    input.params.subscriberId,
                    {
                        userId: user.id,
                        label: user.name.trim() || user.email || user.id,
                    }
                )
            })
    }

    @Implement(contract.subscriberRemove)
    subscriberRemove() {
        return procedure(contract.subscriberRemove)
            .use(requireAuth())
            .use(accessDelegated(ADMIN_REASON))
            .effect(function* ({ context, input }) {
                const admin = yield* StatusPageAdminService
                const { user } = context.auth.requireAuth()
                return yield* admin.removeSubscriber(
                    input.body.rootId,
                    input.params.subscriberId,
                    {
                        userId: user.id,
                        label: user.name.trim() || user.email || user.id,
                    }
                )
            })
    }

    @Implement(contract.subscriberResend)
    subscriberResend() {
        return procedure(contract.subscriberResend)
            .use(requireAuth())
            .use(accessDelegated(ADMIN_REASON))
            .effect(function* ({ context, input }) {
                const admin = yield* StatusPageAdminService
                const { user } = context.auth.requireAuth()
                return yield* admin.resendConfirmation(
                    input.body.rootId,
                    input.params.subscriberId,
                    {
                        userId: user.id,
                        label: user.name.trim() || user.email || user.id,
                    }
                )
            })
    }

    @Implement(contract.subscriberSuppress)
    subscriberSuppress() {
        return procedure(contract.subscriberSuppress)
            .use(requireAuth())
            .use(accessDelegated(ADMIN_REASON))
            .effect(function* ({ context, input }) {
                const admin = yield* StatusPageAdminService
                const { user } = context.auth.requireAuth()
                return yield* admin.suppressSubscriber(
                    input.body.rootId,
                    input.params.subscriberId,
                    {
                        ...(input.body.reason === undefined
                            ? {}
                            : { reason: input.body.reason }),
                    },
                    {
                        userId: user.id,
                        label: user.name.trim() || user.email || user.id,
                    }
                )
            })
    }

    @Implement(contract.subscriberUnsuppress)
    subscriberUnsuppress() {
        return procedure(contract.subscriberUnsuppress)
            .use(requireAuth())
            .use(accessDelegated(ADMIN_REASON))
            .effect(function* ({ context, input }) {
                const admin = yield* StatusPageAdminService
                const { user } = context.auth.requireAuth()
                return yield* admin.unsuppressSubscriber(
                    input.body.rootId,
                    input.params.subscriberId,
                    {
                        userId: user.id,
                        label: user.name.trim() || user.email || user.id,
                    }
                )
            })
    }
}
