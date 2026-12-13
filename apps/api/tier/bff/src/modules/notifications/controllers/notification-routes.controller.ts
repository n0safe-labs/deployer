import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    notificationRouteCreateContract,
    notificationRouteDeleteContract,
    notificationRoutesGetContract,
    notificationRouteUpdateContract,
} from '@deployer/bff-contracts/modules/notifications'
import { accessRequired, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { NotificationRoutingSettings } from '../notifications.access'
import { notificationActor } from '../notifications.actor'
import { NotificationRoutesService } from '../services/notification-route.service'

const READ_ROLES = ['superAdmin', 'admin', 'operator'] as const
const WRITE_ROLES = ['superAdmin', 'admin'] as const

/**
 * Settings → Notifications → Routing rules.
 *
 * A route decides where pages go, so operators may read it (a page they received
 * must be explainable) and admins own the writes, exactly like the maintenance
 * and alert-rule screens. The write projects into `alert_rules`; see
 * `NotificationRoutesService`.
 */
@Controller()
export class NotificationRoutesController {
    @Implement(notificationRoutesGetContract)
    routes() {
        return procedure(notificationRoutesGetContract)
            .use(requireAuth())
            .use(requirePlatformRole([...READ_ROLES]))
            .use(accessRequired(NotificationRoutingSettings.can('read')))
            .effect(function* () {
                const routes = yield* NotificationRoutesService
                return yield* routes.overview()
            })
    }

    @Implement(notificationRouteCreateContract)
    createRoute() {
        return procedure(notificationRouteCreateContract)
            .use(requireAuth())
            .use(requirePlatformRole([...WRITE_ROLES]))
            .use(accessRequired(NotificationRoutingSettings.can('manage')))
            .effect(function* ({ context, input }) {
                const routes = yield* NotificationRoutesService
                return yield* routes.create(
                    notificationActor(context.auth.requireAuth().user),
                    input
                )
            })
    }

    @Implement(notificationRouteUpdateContract)
    updateRoute() {
        return procedure(notificationRouteUpdateContract)
            .use(requireAuth())
            .use(requirePlatformRole([...WRITE_ROLES]))
            .use(accessRequired(NotificationRoutingSettings.can('manage')))
            .effect(function* ({ context, input }) {
                const routes = yield* NotificationRoutesService
                return yield* routes.update(
                    notificationActor(context.auth.requireAuth().user),
                    input.params.id,
                    input.body ?? {}
                )
            })
    }

    @Implement(notificationRouteDeleteContract)
    deleteRoute() {
        return procedure(notificationRouteDeleteContract)
            .use(requireAuth())
            .use(requirePlatformRole([...WRITE_ROLES]))
            .use(accessRequired(NotificationRoutingSettings.can('manage')))
            .effect(function* ({ context, input }) {
                const routes = yield* NotificationRoutesService
                return yield* routes.remove(
                    notificationActor(context.auth.requireAuth().user),
                    input.params.id
                )
            })
    }
}
