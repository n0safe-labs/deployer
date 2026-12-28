import { createModuleContext } from '@deployer/nest-effect'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClientRegistry, ServiceClients } from '@deployer/shared/server'

import { ScreenReadService } from '../../shared/screen-read/services/screen-read.service'

import { ServiceHealthController } from './controllers/service-health.controller'
import { ServiceHealthHistoryRepository } from './repositories/service-health-history.repository'
import { ServiceHealthClientsPort } from './service-health.clients.port'
import { ServiceHealthService } from './services/service-health.service'

/**
 * Service health and components — two service tabs, one composer. (`ServiceHealthModule` is the platform readiness module in `@deployer/shared/server`; this one is the two screens.)
 *
 * Declares the readers it consumes, like every module in this tier. The registry is not
 * declared: it comes from the `@Global()` `ServiceClientModule`, and `ServiceHealthClientsPort`
 * is bound to the ONE registry with `useExisting`. `ScreenReadService` is provided here because
 * the two methods read the service row through it. `ServiceClients` and `PlatformSecret` are the module
 * context's extra keys: the history repository yields them at call time to sign a system-actor claim and
 * ask health for its probe rows.
 */
export class ServiceHealthTabsModule extends createModuleContext(
    {
        controllers: [ServiceHealthController],
        providers: [
            {
                provide: ServiceHealthClientsPort,
                useExisting: ServiceClientRegistry,
            },
            { provide: ScreenReadService, useClass: ScreenReadService.live },
            {
                provide: ServiceHealthHistoryRepository,
                useClass: ServiceHealthHistoryRepository.live,
            },
            {
                provide: ServiceHealthService,
                useClass: ServiceHealthService.live,
            },
        ],
    },
    ServiceClients,
    PlatformSecret
) {}
