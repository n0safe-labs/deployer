import { createModuleContext } from '@deployer/nest-effect'

import { ScreenReadService } from '@/modules/shared/services/screen-read.service'

import { ServicesDirectoryController } from './controllers/services-directory.controller'
import { ServicesDirectoryService } from './services/services-directory.service'

/** The services screen. Owns its controller, its read service and the shared reader. */
export class ServicesDirectoryModule extends createModuleContext({
    controllers: [ServicesDirectoryController],
    providers: [
        {
            provide: ServicesDirectoryService,
            useClass: ServicesDirectoryService.live,
        },
        { provide: ScreenReadService, useClass: ScreenReadService.live },
    ],
}) {}
