import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { StatusPageInternalController } from './controllers/status-page-internal.controller'
import { StatusPageRepository } from './repositories/status-page.repository'

/** Identity owns the canonical status-page tables. */
export class StatusPageDomainModule extends createModuleContext(
    {
        controllers: [StatusPageInternalController],
        providers: [
            {
                provide: StatusPageRepository,
                useClass: StatusPageRepository.live,
            },
        ],
    },
    DatabasePort
) {}
