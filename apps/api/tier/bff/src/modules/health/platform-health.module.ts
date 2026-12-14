import { createModuleContext } from '@deployer/nest-effect'

import {
    PlatformHealthController,
    PlatformHealthProbeController,
} from './controllers/platform-health.controller'
import { PlatformStatusController } from './controllers/platform-status.controller'
import { PlatformHealthService } from './services/platform-health.service'

/**
 * The platform health roll-up.
 *
 * `PlatformHealthService` is exported: other BFF modules report on the platform,
 * and re-implementing the fan-out there would be a second answer to "is the
 * platform fine?".
 */
export class PlatformHealthModule extends createModuleContext(
    {
        controllers: [
            PlatformHealthController,
            PlatformHealthProbeController,
            PlatformStatusController,
        ],
        providers: [
            {
                provide: PlatformHealthService,
                useClass: PlatformHealthService.live,
            },
        ],
        exports: [PlatformHealthService],
    },
    PlatformHealthService
) {}
