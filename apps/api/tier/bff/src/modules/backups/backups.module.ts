import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { BackupsClientsPort } from './backups.ports'
import { BackupsController } from './controllers/backups.controller'
import { BackupsService } from './services/backups.service'

/**
 * Platform database backups — `/backups`.
 *
 * The runtime owns the Postgres dump and restore; this module owns the screen's
 * read/write composition. The clients port is bound to the ONE `@Global()`
 * registry with `useExisting`, like every other service-runtime screen.
 */
export class BackupsModule extends createModuleContext(
    {
        controllers: [BackupsController],
        providers: [
            {
                provide: BackupsClientsPort,
                useExisting: ServiceClientRegistry,
            },
            { provide: BackupsService, useClass: BackupsService.live },
        ],
    },
    BackupsService
) {}
