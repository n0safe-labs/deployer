import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ScreenReadService } from '@/shared/screen-read/services/screen-read.service'

import { IncidentRepository } from '../inbox/repositories/incident.repository'

import { BffCommentsController } from './controllers/comments.controller'
import { BffCommentsService } from './services/comments.service'

/**
 * Comments at the edge (D05).
 *
 * `IncidentRepository` and `ScreenReadService` are declared here rather than
 * imported from their owning modules — the InboxModule/ProjectsModule
 * precedent: both are stateless Effect services over `DatabasePort`/the
 * global service clients, and redeclaring them keeps this module assemblable
 * without pulling the inbox's consumer registration along. The service
 * clients (`ServiceClients`, `ProjectReadsPort`, …) come from the global
 * client module.
 */
export class BffCommentsModule extends createModuleContext(
    {
        controllers: [BffCommentsController],
        providers: [
            { provide: ScreenReadService, useClass: ScreenReadService.live },
            { provide: IncidentRepository, useClass: IncidentRepository.live },
            { provide: BffCommentsService, useClass: BffCommentsService.live },
        ],
        exports: [BffCommentsService],
    },
    DatabasePort
) {}
