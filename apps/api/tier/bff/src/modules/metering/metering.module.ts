import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { MeteringController } from './controllers/metering.controller'
import { MeteringClientsPort } from './metering.clients.port'
import { MeteringService } from './services/metering.service'

/**
 * Metering — the dashboard's `/settings/metering` screen.
 *
 * The reader is declared here; the clients are bound to the one `@Global()`
 * registry with `useExisting`, like every other screen module.
 */
export class MeteringModule extends createModuleContext({
    controllers: [MeteringController],
    providers: [
        { provide: MeteringClientsPort, useExisting: ServiceClientRegistry },
        { provide: MeteringService, useClass: MeteringService.live },
    ],
}) {}
