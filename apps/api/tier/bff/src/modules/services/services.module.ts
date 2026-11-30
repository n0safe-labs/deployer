import { createModuleContext, effectHostProvider } from '@deployer/nest-effect'

import { ProjectsModule } from '../projects/projects.module'
import { ProjectsReadService } from '../projects/services/projects-read.service'
import { ScreenReadService } from '../shared/services/screen-read.service'
import { ProjectsWriteService } from '../projects/services/projects-write.service'

import { ServicesController } from './services.controller'

/** Services addressed by id: the migration target for the old project-scoped service routes. */
export class ServicesModule extends createModuleContext(
    {
        imports: [ProjectsModule],
        controllers: [ServicesController],
        providers: [effectHostProvider(), { provide: ScreenReadService, useClass: ScreenReadService.live }],
    },
    ScreenReadService,
    ProjectsReadService,
    ProjectsWriteService
) {}
