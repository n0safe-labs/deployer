import { createModuleContext } from '@deployer/nest-effect'
import { ServiceClientRegistry } from '@deployer/shared/server'

import { bffServiceClientOptions } from '@/clients/service-client-options'

import { FleetController } from './controllers/fleet.controller'
import { FleetClientsPort, ScanClientsPort } from './fleet.clients.port'
import { FleetService } from './services/fleet.service'

/**
 * Fleet — the dashboard's Fleet section.
 *
 * Declares the readers it consumes, like every module in this tier. The clients are not declared:
 * they come from the `@Global()` `ServiceClientModule`, and `FleetClientsPort` is bound to the ONE
 * registry with `useExisting`.
 */
export class FleetModule extends createModuleContext({
    controllers: [FleetController],
    providers: [
        {
            provide: FleetClientsPort,
            useExisting: ServiceClientRegistry,
        },
        {
            provide: ScanClientsPort,
            useFactory: () =>
                new ServiceClientRegistry({
                    ...bffServiceClientOptions,
                    timeoutMs: 300_000,
                }),
        },
        { provide: FleetService, useClass: FleetService.live },
    ],
}) {}
