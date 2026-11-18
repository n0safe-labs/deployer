import { createModuleContext } from '@deployer/nest-effect'

import { OverviewComposerService } from '@/modules/shared/services/overview-composer.service'
import { ScreenReadService } from '@/modules/shared/services/screen-read.service'

import { ProjectsDirectoryController } from './controllers/projects-directory.controller'
import { ProjectsDirectoryService } from './services/projects-directory.service'

/**
 * The projects directory screen.
 *
 * Declares its own controller + read service, and the two readers the read
 * service uses. Every one is a stateless `Context.Service` tag bound to its
 * `.live` class: no constructors, no lifetime, nothing to share across modules.
 */
export class ProjectsDirectoryModule extends createModuleContext({
    controllers: [ProjectsDirectoryController],
    providers: [
        {
            provide: ProjectsDirectoryService,
            useClass: ProjectsDirectoryService.live,
        },
        { provide: ScreenReadService, useClass: ScreenReadService.live },
        {
            provide: OverviewComposerService,
            useClass: OverviewComposerService.live,
        },
    ],
}) {}
