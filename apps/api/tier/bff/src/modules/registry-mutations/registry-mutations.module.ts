import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { RegistryMutationsController } from './controllers/registry-mutations.controller'
import { RegistryMutationsClientsPort } from './registry-mutations.clients.port'
import { RegistryMutationsService } from './services/registry-mutations.service'

/**
 * External registry tag/manifest mutations at the BFF edge (H09 feature 5).
 * The port is bound to the one global `ServiceClientRegistry` with `useExisting`.
 */
export class RegistryMutationsModule extends createModuleContext({
    controllers: [RegistryMutationsController],
    providers: [
        {
            provide: RegistryMutationsClientsPort,
            useExisting: ServiceClientRegistry,
        },
        {
            provide: RegistryMutationsService,
            useClass: RegistryMutationsService.live,
        },
    ],
    exports: [RegistryMutationsService],
}) {}
