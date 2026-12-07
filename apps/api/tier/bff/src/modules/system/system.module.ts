import { createModuleContext } from '@deployer/nest-effect'

import { SystemController } from './controllers/system.controller'
import { SystemInfoService } from './services/system-info.service'

/** The API version handshake. Public and stateless. */
export class SystemModule extends createModuleContext({
    controllers: [SystemController],
    providers: [
        { provide: SystemInfoService, useClass: SystemInfoService.live },
    ],
}) {}
