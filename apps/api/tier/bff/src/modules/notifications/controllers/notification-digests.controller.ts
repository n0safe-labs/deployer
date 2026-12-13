import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    notificationDigestsFlushContract,
    notificationDigestsGetContract,
} from '@deployer/bff-contracts/modules/notifications'
import { accessRequired, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { NotificationRoutingSettings } from '../notifications.access'
import { notificationActor } from '../notifications.actor'
import { NotificationRoutesService } from '../services/notification-route.service'

const ON_CALL_ROLES = ['superAdmin', 'admin', 'operator'] as const

/**
 * Settings → Notifications → Digests.
 *
 * A digest is a held batch a route asked for; flushing it is an explicit action
 * (the page opens, an operator presses Flush due), never a timer. The flush is
 * idempotent at the delivery ledger, so pressing it twice cannot double-send.
 */
@Controller()
export class NotificationDigestsController {
    @Implement(notificationDigestsGetContract)
    digests() {
        return procedure(notificationDigestsGetContract)
            .use(requireAuth())
            .use(requirePlatformRole([...ON_CALL_ROLES]))
            .use(accessRequired(NotificationRoutingSettings.can('read')))
            .effect(function* () {
                const routes = yield* NotificationRoutesService
                return yield* routes.digests()
            })
    }

    @Implement(notificationDigestsFlushContract)
    flushDigests() {
        return procedure(notificationDigestsFlushContract)
            .use(requireAuth())
            .use(requirePlatformRole([...ON_CALL_ROLES]))
            .use(accessRequired(NotificationRoutingSettings.can('read')))
            .effect(function* ({ context, input }) {
                const routes = yield* NotificationRoutesService
                return yield* routes.flush(
                    notificationActor(context.auth.requireAuth().user),
                    input.routeId
                )
            })
    }
}
