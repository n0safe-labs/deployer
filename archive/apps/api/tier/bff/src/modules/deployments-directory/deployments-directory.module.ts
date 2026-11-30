import { createModuleContext } from '@deployer/nest-effect'

import { ScreenReadService } from '@/modules/shared/services/screen-read.service'

import { DeploymentsDirectoryController } from './controllers/deployments-directory.controller'
import { DeploymentsDirectoryService } from './services/deployments-directory.service'

export class DeploymentsDirectoryModule extends createModuleContext({
    controllers: [DeploymentsDirectoryController],
    providers: [
        {
            provide: DeploymentsDirectoryService,
            useClass: DeploymentsDirectoryService.live,
        },
        { provide: ScreenReadService, useClass: ScreenReadService.live },
    ],
}) {}
