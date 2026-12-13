import { createModuleContext } from '@deployer/nest-effect'

import { ScreenReadService } from '../../shared/screen-read/services/screen-read.service'

import { ProjectsTransferController } from './controllers/projects-transfer.controller'
import { ProjectsController } from './controllers/projects.controller'
import { ProjectsReadService } from './services/projects-read.service'
import { ProjectsTransferService } from './services/projects-transfer.service'
import { ProjectsWriteService } from './services/projects-write.service'

/**
 * Projects: the dashboard's Projects section.
 *
 * Declares the readers it consumes, like every module in this tier. The service
 * clients (`ProjectReadsPort`, `RuntimeReadsPort`, `IdentityReadsPort`) come from
 * the `@Global()` client module, so they are not declared here.
 */
export class ProjectsModule extends createModuleContext({
    controllers: [ProjectsController, ProjectsTransferController],
    providers: [
        { provide: ScreenReadService, useClass: ScreenReadService.live },
        { provide: ProjectsReadService, useClass: ProjectsReadService.live },
        { provide: ProjectsWriteService, useClass: ProjectsWriteService.live },
        {
            provide: ProjectsTransferService,
            useClass: ProjectsTransferService.live,
        },
    ],
    exports: [
        ScreenReadService,
        ProjectsReadService,
        ProjectsWriteService,
        ProjectsTransferService,
    ],
}) {}
