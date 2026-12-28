import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { NotificationsModule } from '@deployer/shared/core/modules/notifications/index'

import { IdentityNotificationsActionsInternalController } from './controllers/identity-notifications-actions-internal.controller'
import { IdentityNotificationsInternalController } from './controllers/identity-notifications-internal.controller'
import { NotificationReadRepository } from './repositories/notification-read.repository'

/**
 * Peer surface for identity-owned notification, incident, alert-rule and
 * escalation-policy rows, plus the write/control actions which delegate to the
 * shared notification repositories and dispatcher.
 *
 * `NotificationsModule` is the same global shared module identity already loads
 * for push; importing it here makes the repository/dispatcher services visible
 * to this module's controllers without constructing a second notification engine.
 * Nothing imports this module, so it exports nothing.
 */
export class NotificationsDomainModule extends createModuleContext(
    {
        imports: [NotificationsModule],
        controllers: [
            IdentityNotificationsInternalController,
            IdentityNotificationsActionsInternalController,
        ],
        providers: [
            {
                provide: NotificationReadRepository,
                useClass: NotificationReadRepository.live,
            },
        ],
    },
    DatabasePort
) {}
