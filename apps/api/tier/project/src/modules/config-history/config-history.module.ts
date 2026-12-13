import { createModuleContext, effectHostProvider } from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ConfigRevisionStore } from './repositories/config-history.repository'
import { ConfigHistoryService } from './services/config-history.service'

/**
 * Dashboard config history (PROJ-029).
 *
 * A leaf module: it owns no rows of its own beyond the ledger and reads/writes
 * project, service and environment config columns directly. That is why the
 * project and service domain modules can import it without a cycle — history
 * needs no access policy and no other domain service, only the database.
 */
export class ConfigHistoryModule extends createModuleContext(
    {
        imports: [DatabaseModule],
        providers: [
            effectHostProvider(),
            {
                provide: ConfigRevisionStore,
                useValue: ConfigRevisionStore.live,
            },
            {
                provide: ConfigHistoryService,
                useValue: ConfigHistoryService.live,
            },
        ],
        exports: [ConfigRevisionStore, ConfigHistoryService],
    },
    DatabasePort
) {}
