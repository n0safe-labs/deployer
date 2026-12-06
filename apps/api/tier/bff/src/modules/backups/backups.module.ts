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
                // A dump is not a read: `pg_dump` on even a small database can
                // exceed the registry's 15 s default, and cancelling it leaves a
                // half-written archive. Give this screen its own registry with a
                // deadline long enough for the runtime's synchronous dump/restore.
                useFactory: () =>
                    new ServiceClientRegistry({ timeoutMs: 120_000 }),
            },
            { provide: BackupsService, useClass: BackupsService.live },
        ],
    },
    BackupsService
) {}
