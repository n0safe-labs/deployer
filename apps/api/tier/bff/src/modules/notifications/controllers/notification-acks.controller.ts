import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    notificationAckAcknowledgeContract,
    notificationAcksGetContract,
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
 * Alerts → Acknowledgements.
 *
 * Reading and acknowledging use the settings read gate: the person who was paged
 * has to be able to stop the escalation, and that is an operator action. The
 * acknowledgement updates the route's own deadline and stops the existing
 * on-call escalation for the resource; it never starts a second worker.
 */
@Controller()
export class NotificationAcksController {
    @Implement(notificationAcksGetContract)
    acks() {
        return procedure(notificationAcksGetContract)
            .use(requireAuth())
            .use(requirePlatformRole([...ON_CALL_ROLES]))
            .use(accessRequired(NotificationRoutingSettings.can('read')))
            .effect(function* () {
                const routes = yield* NotificationRoutesService
                return yield* routes.acks()
            })
    }

    @Implement(notificationAckAcknowledgeContract)
    acknowledge() {
        return procedure(notificationAckAcknowledgeContract)
            .use(requireAuth())
            .use(requirePlatformRole([...ON_CALL_ROLES]))
            .use(accessRequired(NotificationRoutingSettings.can('read')))
            .effect(function* ({ context, input }) {
                const routes = yield* NotificationRoutesService
                return yield* routes.acknowledge(
                    notificationActor(context.auth.requireAuth().user),
                    input.params.id
                )
            })
    }
}
