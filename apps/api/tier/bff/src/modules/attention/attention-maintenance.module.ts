import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { NotificationControlRepository } from '@deployer/shared/core/modules/notifications/index'
import type { NotificationControlRepositoryShape } from '@deployer/shared/core/modules/notifications/index'

import { PlatformAuditModule } from '../platform-audit/platform-audit.module'
import { PlatformAuditRepository } from '../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../platform-audit/services/platform-audit.service'

import { AttentionMaintenanceRepository } from './attention-maintenance.repository'
import { AttentionMaintenanceService } from './attention-maintenance.service'
import { AttentionMaintenanceController } from './controllers/maintenance.controller'

import type { Context } from 'effect'

/**
 * Maintenance windows under attention (the inbox/service surface).
 *
 * The control repository is built here over `DatabasePort` (the same factory
 * the alerts module uses) instead of importing the notifications module,
 * which would register its dispatcher consumers a second time in this
 * process. The audit writer is the global platform-audit module.
 */
export class AttentionMaintenanceModule extends createModuleContext(
    {
        imports: [PlatformAuditModule],
        controllers: [AttentionMaintenanceController],
        providers: [
            {
                provide: NotificationControlRepository,
                useFactory: (
                    database: Context.Service.Shape<typeof DatabasePort>
                ) => new NotificationControlRepository.live(database),
                inject: [DatabasePort],
            },
            {
                provide: AttentionMaintenanceRepository,
                useFactory: (control: NotificationControlRepositoryShape) =>
                    new AttentionMaintenanceRepository.live(control),
                inject: [NotificationControlRepository],
            },
            {
                provide: AttentionMaintenanceService,
                useClass: AttentionMaintenanceService.live,
            },
        ],
    },
    DatabasePort,
    PlatformAuditRepository,
    PlatformAuditService,
    NotificationControlRepository,
    AttentionMaintenanceRepository,
    AttentionMaintenanceService
) {}
