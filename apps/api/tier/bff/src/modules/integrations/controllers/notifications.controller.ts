import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { NotificationsService } from '../services/notifications.service'
import { WebhooksService } from '../services/webhooks.service'

const DELEGATED =
    'the identity and fleet services decide who may read or change delivery configuration (it is a platform capability); the BFF forwards the credentials'

/**
 * Notification channels, the delivery log and the webhooks page.
 *
 * Delivery configuration decides where the platform makes outbound requests, so it is a
 * platform capability that identity enforces, not something a project role can reach. The
 * BFF forwards the caller's credentials and keeps no rule of its own.
 */
@Controller()
export class NotificationsController {
    @Implement(bffContract.integrations.channels)
    channels() {
        return procedure(bffContract.integrations.channels)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const notifications = yield* NotificationsService
                return yield* notifications.channels()
            })
    }

    @Implement(bffContract.integrations.channelCreate)
    channelCreate() {
        return procedure(bffContract.integrations.channelCreate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const notifications = yield* NotificationsService
                return yield* notifications.createChannel(input)
            })
    }

    @Implement(bffContract.integrations.channelUpdate)
    channelUpdate() {
        return procedure(bffContract.integrations.channelUpdate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const notifications = yield* NotificationsService
                return yield* notifications.updateChannel(
                    input.params.id,
                    input.body ?? {}
                )
            })
    }

    @Implement(bffContract.integrations.channelDelete)
    channelDelete() {
        return procedure(bffContract.integrations.channelDelete)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const notifications = yield* NotificationsService
                return yield* notifications.deleteChannel(input.params.id)
            })
    }

    @Implement(bffContract.integrations.channelTest)
    channelTest() {
        return procedure(bffContract.integrations.channelTest)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const notifications = yield* NotificationsService
                return yield* notifications.testChannel(input.params.id)
            })
    }

    @Implement(bffContract.integrations.deliveries)
    deliveries() {
        return procedure(bffContract.integrations.deliveries)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const notifications = yield* NotificationsService
                return yield* notifications.deliveries(input)
            })
    }

    @Implement(bffContract.integrations.webhooks)
    webhooks() {
        return procedure(bffContract.integrations.webhooks)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const webhooks = yield* WebhooksService
                return yield* webhooks.list()
            })
    }
}
