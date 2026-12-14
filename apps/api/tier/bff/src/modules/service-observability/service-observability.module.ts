import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { ScreenReadService } from '../../shared/screen-read/services/screen-read.service'

import { ServiceObservabilityController } from './controllers/service-observability.controller'
import { ServiceObservabilityClientsPort } from './service-observability.clients.port'
import { ServiceObservabilityService } from './services/service-observability.service'

/**
 * Service observability — the log and metric tabs of one service.
 *
 * Declares the readers it consumes, like every module in this tier. The client is not
 * declared: it comes from the `@Global()` `ServiceClientModule`, and the port is bound to the
 * ONE registry with `useExisting`.
 */
export class ServiceObservabilityModule extends createModuleContext({
    controllers: [ServiceObservabilityController],
    providers: [
        {
            provide: ServiceObservabilityClientsPort,
            useExisting: ServiceClientRegistry,
        },
        { provide: ScreenReadService, useClass: ScreenReadService.live },
        {
            provide: ServiceObservabilityService,
            useClass: ServiceObservabilityService.live,
        },
    ],
}) {}
