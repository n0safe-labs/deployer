import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { UpgradeController } from './controllers/upgrade.controller'
import { UpgradeService } from './services/upgrade.service'
import { UpgradeClientsPort } from './upgrade.ports'

/**
 * Platform upgrade — `/upgrade`.
 *
 * The orchestrator owns the upgrade coordinator and journal; this module owns
 * the screen's composition and the console access rule. The client port is
 * bound to the ONE `@Global()` registry with `useExisting`.
 */
export class UpgradeModule extends createModuleContext(
    {
        controllers: [UpgradeController],
        providers: [
            {
                provide: UpgradeClientsPort,
                useExisting: ServiceClientRegistry,
            },
            { provide: UpgradeService, useClass: UpgradeService.live },
        ],
    },
    UpgradeService
) {}
