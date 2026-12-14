import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessSelf, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { NotificationsService } from '../services/notifications.service'

const SELF_REASON =
    "push devices are the caller's own: identity keys every subscription by the session's user, never by anything in the request"

/**
 * The caller's own push devices.
 *
 * Strictly personal: a subscription belongs to the account that made it, and identity
 * reads and writes them by the session's user. The id is never taken from the request.
 */
@Controller()
export class PushController {
    @Implement(bffContract.integrations.push)
    push() {
        return procedure(bffContract.integrations.push)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* () {
                const notifications = yield* NotificationsService
                return yield* notifications.pushDevices()
            })
    }

    @Implement(bffContract.integrations.pushSubscribe)
    pushSubscribe() {
        return procedure(bffContract.integrations.pushSubscribe)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ input }) {
                const notifications = yield* NotificationsService
                return yield* notifications.subscribePush(input)
            })
    }

    @Implement(bffContract.integrations.pushUnsubscribe)
    pushUnsubscribe() {
        return procedure(bffContract.integrations.pushUnsubscribe)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ input }) {
                const notifications = yield* NotificationsService
                return yield* notifications.unsubscribePush(input.endpoint)
            })
    }

    @Implement(bffContract.integrations.pushTest)
    pushTest() {
        return procedure(bffContract.integrations.pushTest)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* () {
                const notifications = yield* NotificationsService
                return yield* notifications.testPush()
            })
    }
}
