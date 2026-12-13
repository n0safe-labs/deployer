import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { DatabasesController } from './controllers/databases.controller'
import { DatabasesClientsPort } from './databases.clients.port'
import { DatabasesService } from './services/databases.service'

/**
 * Managed databases — `/databases`.
 *
 * The runtime owns the rows, the swarm services and volumes, the backup ledger and
 * the PITR archive; this module is the edge's forwarding surface. The clients port
 * is bound to the one `@Global()` registry with `useExisting`, like every other
 * runtime-backed screen.
 */
export class DatabasesModule extends createModuleContext({
    controllers: [DatabasesController],
    providers: [
        {
            provide: DatabasesClientsPort,
            useExisting: ServiceClientRegistry,
        },
        { provide: DatabasesService, useClass: DatabasesService.live },
    ],
}) {}
