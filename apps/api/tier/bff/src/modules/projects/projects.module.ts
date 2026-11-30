import { createModuleContext } from '@deployer/nest-effect'

import { ScreenReadService } from '../shared/services/screen-read.service'

import { ProjectsController } from './controllers/projects.controller'
import { ProjectsReadService } from './services/projects-read.service'
import { ProjectsWriteService } from './services/projects-write.service'

/**
 * Projects: the dashboard's Projects section.
 *
 * Declares the readers it consumes, like every module in this tier. The service
 * clients (`ProjectReadsPort`, `RuntimeReadsPort`, `IdentityReadsPort`) come from
 * the `@Global()` client module, so they are not declared here.
 */
export class ProjectsModule extends createModuleContext({
    controllers: [ProjectsController],
    providers: [
        { provide: ScreenReadService, useClass: ScreenReadService.live },
        { provide: ProjectsReadService, useClass: ProjectsReadService.live },
        { provide: ProjectsWriteService, useClass: ProjectsWriteService.live },
    ],
    exports: [ScreenReadService, ProjectsReadService, ProjectsWriteService],
}) {}
