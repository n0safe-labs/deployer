import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { ContainersClientsPort } from './containers.clients.port'
import { ContainerController } from './controllers/containers.controller'
import { ContainersService } from './services/containers.service'

/**
 * Containers — the container detail screen: metrics, processes, files and a shell.
 *
 * Declares the reader it consumes, like every module in this tier. The client is not declared: it
 * comes from the `@Global()` `ServiceClientModule`, and `ContainersClientsPort` is bound to the ONE
 * registry with `useExisting`.
 */
export class ContainersModule extends createModuleContext({
    controllers: [ContainerController],
    providers: [
        {
            provide: ContainersClientsPort,
            useExisting: ServiceClientRegistry,
        },
        { provide: ContainersService, useClass: ContainersService.live },
    ],
}) {}
