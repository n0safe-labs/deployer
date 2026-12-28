import { createModuleContext } from '@deployer/nest-effect'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClients } from '@deployer/shared/server'

import { AlertsModule } from '../alerts/alerts.module'
import { BackupsModule } from '../backups/backups.module'
import { PlatformMetricsModule } from '../platform-metrics/platform-metrics.module'
import { PlatformAuditModule } from '../platform-audit/platform-audit.module'

import { WorkerTasksController } from './controllers/worker-tasks.controller'

/**
 * The standalone worker's task entrypoint.
 *
 * Imports the owner modules and exports nothing: the controller only yields
 * the services those modules export, and the global dependencies
 * (`ServiceClients`, `PlatformSecret`) are declared here the same way sibling
 * modules declare them.
 */
export class WorkerTasksModule extends createModuleContext(
    {
        imports: [
            BackupsModule,
            PlatformAuditModule,
            PlatformMetricsModule,
            AlertsModule,
        ],
        controllers: [WorkerTasksController],
    },
    ServiceClients,
    PlatformSecret
) {}
