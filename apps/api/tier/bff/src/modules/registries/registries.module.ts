import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { RegistriesController } from './controllers/registries.controller'
import { RegistriesClientsPort } from './registries.clients.port'
import { RegistriesService } from './services/registries.service'

/**
 * Registries — Settings → Registries.
 *
 * The controllers and the composer are declared here; the clients are not. The port is bound to
 * the one `@Global()` registry with `useExisting`.
 */
export class RegistriesModule extends createModuleContext({
    controllers: [RegistriesController],
    providers: [
        { provide: RegistriesClientsPort, useExisting: ServiceClientRegistry },
        { provide: RegistriesService, useClass: RegistriesService.live },
    ],
}) {}
