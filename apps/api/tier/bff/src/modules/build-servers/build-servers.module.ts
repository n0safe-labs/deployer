import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { BuildServersClientsPort } from './build-servers.clients.port'
import { BuildServersController } from './controllers/build-servers.controller'
import { BuildServersService } from './services/build-servers.service'

/**
 * Build servers — `/settings/build-servers`.
 *
 * The runtime owns the configuration, sealed TLS material, remote engine and
 * probe; this module is the edge's forwarding surface. The clients port is
 * bound to the one `@Global()` registry with `useExisting`.
 */
export class BuildServersModule extends createModuleContext({
    controllers: [BuildServersController],
    providers: [
        {
            provide: BuildServersClientsPort,
            useExisting: ServiceClientRegistry,
        },
        { provide: BuildServersService, useClass: BuildServersService.live },
    ],
}) {}
