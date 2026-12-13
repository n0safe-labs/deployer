import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { RequestsController } from './controllers/requests.controller'
import { RequestsClientsPort } from './requests.clients.port'
import { RequestsService } from './services/requests.service'

/**
 * Requests — the dashboard's `/requests` screen.
 *
 * The runtime owns the access-log reader, the bounded store and the aggregates;
 * this module is the edge's screen composition. The clients port is bound to the
 * one `@Global()` registry with `useExisting`, like every other runtime-backed
 * screen.
 */
export class RequestsModule extends createModuleContext({
    controllers: [RequestsController],
    providers: [
        {
            provide: RequestsClientsPort,
            useExisting: ServiceClientRegistry,
        },
        { provide: RequestsService, useClass: RequestsService.live },
    ],
}) {}
