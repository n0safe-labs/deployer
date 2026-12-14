import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { ScreenReadService } from '../../shared/screen-read/services/screen-read.service'

import { BuildsClientsPort } from './builds.clients.port'
import { BuildsController } from './controllers/builds.controller'
import { BuildsService } from './services/builds.service'

/**
 * Builds — `/builds` and the project registry panel.
 *
 * The runtime owns the attempt ledger, the log stream, the artifact evidence and
 * the registry calls; this module is the edge's forwarding surface, with the
 * project tenancy check (`ScreenReadService`) before anything is forwarded. The
 * clients port is bound to the one `@Global()` registry with `useExisting`.
 */
export class BuildsModule extends createModuleContext({
    controllers: [BuildsController],
    providers: [
        {
            provide: BuildsClientsPort,
            useExisting: ServiceClientRegistry,
        },
        { provide: ScreenReadService, useClass: ScreenReadService.live },
        { provide: BuildsService, useClass: BuildsService.live },
    ],
}) {}
