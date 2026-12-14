import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { EdgeController } from './controllers/edge.controller'
import { EdgeClientsPort } from './edge.clients.port'
import { EdgeService } from './services/edge.service'

/**
 * Edge functions — `/edge`.
 *
 * The runtime owns the definitions, version snapshots, provider call and deploy
 * ledger; this module is the screen's surface. The clients port is bound to the
 * one `@Global()` registry with `useExisting`, like every other runtime-backed
 * screen.
 */
export class EdgeModule extends createModuleContext({
    controllers: [EdgeController],
    providers: [
        { provide: EdgeClientsPort, useExisting: ServiceClientRegistry },
        { provide: EdgeService, useClass: EdgeService.live },
    ],
}) {}
