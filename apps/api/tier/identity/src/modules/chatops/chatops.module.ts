import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ChatopsInternalController } from './controllers/chatops-internal.controller'
import { ChatopsRepository } from './repositories/chatops.repository'

/** Identity owns ChatOps connections and the invocation ledger. */
export class ChatopsDomainModule extends createModuleContext(
    {
        controllers: [ChatopsInternalController],
        providers: [
            {
                provide: ChatopsRepository,
                useClass: ChatopsRepository.live,
            },
        ],
    },
    DatabasePort
) {}
