import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { ScreenReadService } from '../shared/services/screen-read.service'

import { ServiceHealthController } from './controllers/service-health.controller'
import { ServiceHealthClientsPort } from './service-health.ports'
import { ServiceHealthService } from './services/service-health.service'

/**
 * Service health and components — two service tabs, one composer. (`ServiceHealthModule` is the platform readiness module in `@deployer/shared/server`; this one is the two screens.)
 *
 * Declares the readers it consumes, like every module in this tier. The registry is not
 * declared: it comes from the `@Global()` `ServiceClientModule`, and `ServiceHealthClientsPort`
 * is bound to the ONE registry with `useExisting`. `ScreenReadService` is provided here because
 * the two methods read the service row through it.
 */
export class ServiceHealthTabsModule extends createModuleContext({
    controllers: [ServiceHealthController],
    providers: [
        {
            provide: ServiceHealthClientsPort,
            useExisting: ServiceClientRegistry,
        },
        { provide: ScreenReadService, useClass: ScreenReadService.live },
        { provide: ServiceHealthService, useClass: ServiceHealthService.live },
    ],
}) {}
