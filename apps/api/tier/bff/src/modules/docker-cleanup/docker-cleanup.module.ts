import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { DockerCleanupController } from './controllers/docker-cleanup.controller'
import { DockerCleanupClientsPort } from './docker-cleanup.clients.port'
import { DockerCleanupService } from './services/docker-cleanup.service'

/**
 * Docker cleanup — `/cleanup/*`.
 *
 * The runtime owns the policy, scheduler, engine scopes and run ledger; this module
 * is the edge's forwarding surface. The clients port is bound to the one
 * `@Global()` registry with `useExisting`.
 */
export class DockerCleanupModule extends createModuleContext({
    controllers: [DockerCleanupController],
    providers: [
        {
            provide: DockerCleanupClientsPort,
            useExisting: ServiceClientRegistry,
        },
        { provide: DockerCleanupService, useClass: DockerCleanupService.live },
    ],
}) {}
