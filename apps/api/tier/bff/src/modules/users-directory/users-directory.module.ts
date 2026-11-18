import { createModuleContext } from '@deployer/nest-effect'

import { ScreenReadService } from '@/modules/shared/services/screen-read.service'

import { UsersDirectoryController } from './controllers/users-directory.controller'
import { UsersDirectoryService } from './services/users-directory.service'

export class UsersDirectoryModule extends createModuleContext({
    controllers: [UsersDirectoryController],
    providers: [
        {
            provide: UsersDirectoryService,
            useClass: UsersDirectoryService.live,
        },
        { provide: ScreenReadService, useClass: ScreenReadService.live },
    ],
}) {}
