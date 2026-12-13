import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    notificationPreferencesGetContract,
    notificationPreferencesUpdateContract,
} from '@deployer/bff-contracts/modules/notifications'
import { accessSelf, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { notificationActor } from '../notifications.actor'
import { NotificationSettingsService } from '../services/notification-settings.service'

const SELF_REASON =
    "notification preferences are per user: the row is keyed by the caller's own id taken from the session, never from the request"

/**
 * Settings → Notifications: the caller's own routing.
 *
 * Shared channels stay under `integrations`; this screen owns quiet hours,
 * subscriptions and digest cadence. `accessSelf` is the whole authorization
 * boundary because there is no cross-user read or write here.
 */
@Controller()
export class NotificationSettingsController {
    @Implement(notificationPreferencesGetContract)
    preferences() {
        return procedure(notificationPreferencesGetContract)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ context }) {
                const settings = yield* NotificationSettingsService
                return yield* settings.preferences(
                    context.auth.requireAuth().user.id
                )
            })
    }

    @Implement(notificationPreferencesUpdateContract)
    updatePreferences() {
        return procedure(notificationPreferencesUpdateContract)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ context, input }) {
                const settings = yield* NotificationSettingsService
                const user = context.auth.requireAuth().user
                return yield* settings.update(
                    user.id,
                    notificationActor(user),
                    input
                )
            })
    }
}
