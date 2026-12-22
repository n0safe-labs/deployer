import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { FailoverExecutionController } from './controllers/failover-execution.controller'
import { FailoverExecutionClientsPort } from './failover-execution.clients.port'
import { FailoverExecutionService } from './failover-execution.service'

/**
 * H09 F1 — failover execution and game-day drill screen module.
 *
 * Forwards every procedure to the fleet service via the shared typed registry;
 * the fleet service owns rows, tenant scope, refusals, rollback and audit.
 */
export class FailoverExecutionModule extends createModuleContext(
    {
        controllers: [FailoverExecutionController],
        providers: [
            {
                provide: FailoverExecutionClientsPort,
                useExisting: ServiceClientRegistry,
            },
            {
                provide: FailoverExecutionService,
                useClass: FailoverExecutionService.live,
            },
        ],
    },
    FailoverExecutionClientsPort,
    FailoverExecutionService
) {}
