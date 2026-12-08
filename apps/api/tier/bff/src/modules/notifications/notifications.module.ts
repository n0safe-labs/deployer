import { createModuleContext } from '@deployer/nest-effect'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { NotificationControlRepository } from '@deployer/shared/core/modules/notifications/index'

import { PlatformAuditModule } from '../platform-audit/platform-audit.module'
import { PlatformAuditRepository } from '../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../platform-audit/services/platform-audit.service'

import { MaintenanceController } from './controllers/maintenance.controller'
import { NotificationSettingsController } from './controllers/notification-settings.controller'
import { NotificationEnvPort } from './notifications.ports'
import { MaintenanceService } from './services/maintenance.service'
import { NotificationSettingsService } from './services/notification-settings.service'

import type { Context } from 'effect'

/**
 * Settings → Notifications and Alerts → Maintenance.
 *
 * The two screens share the control repository (preferences, digest queue,
 * maintenance windows) but not a write path: preferences are self-scoped,
 * maintenance is a platform setting with its own role/capability gate. Building
 * the repository here, over the BFF's global database, deliberately does NOT
 * import `NotificationsModule` — that would register the outbox consumer and the
 * digest worker a second time in this process.
 */
export class NotificationsModule extends createModuleContext(
    {
        imports: [EnvModule, PlatformAuditModule],
        controllers: [NotificationSettingsController, MaintenanceController],
        providers: [
            {
                provide: NotificationControlRepository,
                useFactory: (
                    database: Context.Service.Shape<typeof DatabasePort>
                ) => new NotificationControlRepository.live(database),
                inject: [DatabasePort],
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
        ],
    },
    DatabasePort,
    NotificationEnvPort,
    PlatformAuditRepository,
    PlatformAuditService,
    NotificationControlRepository
) {}
