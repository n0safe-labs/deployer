import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ServiceClientRegistry } from '@/clients/service-registry'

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
 * the two methods read the service row through it. `DatabasePort` is the module context's extra
 * key: the history repository yields it at call time to read the stored probe rows.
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
    DatabasePort
) {}
