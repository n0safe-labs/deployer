import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { AiInternalController } from './controllers/ai-internal.controller'
import { AiRepository } from './repositories/ai.repository'

/** Identity owns the AI control, suggestion and usage ledger rows. */
export class AiDomainModule extends createModuleContext(
    {
        controllers: [AiInternalController],
        providers: [
            {
                provide: AiRepository,
                useClass: AiRepository.live,
            },
        ],
    },
    DatabasePort
) {}
