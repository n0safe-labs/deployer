import { Effect } from 'effect'

import { createModuleContext } from '@deployer/nest-effect'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClients } from '@deployer/shared/server'

import { AlertRuleRepository } from '../alerts/remote/alert-rule.repository'
import { PlatformAuditModule } from '../platform-audit/platform-audit.module'
import { PlatformAuditRepository } from '../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../platform-audit/services/platform-audit.service'
import { OnCallRepository } from '../on-call/remote/on-call.repository'

import { MaintenanceController } from './controllers/maintenance.controller'
import { NotificationAcksController } from './controllers/notification-acks.controller'
import { NotificationDigestsController } from './controllers/notification-digests.controller'
import { NotificationRoutesController } from './controllers/notification-routes.controller'
import { NotificationSettingsController } from './controllers/notification-settings.controller'
import { NotificationEnvPort } from './notifications.ports'
import { NotificationControlRepository } from './remote/control.repository'
import { NotificationDispatcher } from './remote/dispatcher'
import { NotificationRepository } from './remote/notification.repository'
import { NotificationRouteRepository } from './repositories/notification-route.repository'
import { MaintenanceService } from './services/maintenance.service'
import { NotificationRoutesService } from './services/notification-route.service'
import { NotificationSettingsService } from './services/notification-settings.service'

/**
 * Settings → Notifications and Alerts → Maintenance, Acknowledgements, Digests.
 *
 * The screens share the control repository (preferences, digest queue,
 * maintenance windows) but not a write path: preferences are self-scoped,
 * maintenance is a platform setting, and routing rules project into identity's
 * `alert_rules` layer through the remote rule adapter.
 *
 * ── WHY THE CHANNEL/RULE/DISPATCHER STORES ARE REMOTE ───────────────────────
 * Identity owns every notification/alert/on-call table. The BFF reaches them
 * through identity's peer-only internal contract with signed system-actor
 * claims; it keeps only its own routing tables locally. There is no local
 * shared dispatcher, channel registry or email adapter constructed here.
 *
 * Outbox consumption for routes lives in identity alongside the routing tables;
 * this module only exposes the screens.
 */
export class NotificationsModule extends createModuleContext(
    {
        imports: [EnvModule, PlatformAuditModule],
        controllers: [
            NotificationSettingsController,
            MaintenanceController,
            NotificationRoutesController,
            NotificationAcksController,
            NotificationDigestsController,
        ],
        providers: [
            {
                provide: NotificationControlRepository,
                useClass: NotificationControlRepository.live,
            },
            {
                provide: NotificationRepository,
                useClass: NotificationRepository.live,
            },
            {
                provide: NotificationRouteRepository,
                useClass: NotificationRouteRepository.live,
            },
            {
                provide: OnCallRepository,
                useClass: OnCallRepository.live,
            },
            {
                provide: AlertRuleRepository,
                useClass: AlertRuleRepository.live,
            },
            {
                provide: NotificationDispatcher,
                useClass: NotificationDispatcher.live,
            },
            {
                provide: NotificationEnvPort,
                useExisting: EnvService,
            },
            {
                provide: NotificationSettingsService,
                useClass: NotificationSettingsService.live,
            },
            {
                provide: MaintenanceService,
                useClass: MaintenanceService.live,
            },
            {
                provide: NotificationRoutesService,
                useClass: NotificationRoutesService.live,
            },
        ],
    },
    NotificationEnvPort,
    PlatformAuditRepository,
    PlatformAuditService,
    NotificationControlRepository,
    NotificationRepository,
    NotificationRouteRepository,
    OnCallRepository,
    AlertRuleRepository,
    NotificationDispatcher,
    NotificationRoutesService,
    ServiceClients,
    PlatformSecret
) {}
