import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { StacksController } from './controllers/stacks.controller'
import { StacksService } from './services/stacks.service'
import { StacksClientsPort } from './stacks.clients.port'

/**
 * Compose stacks — the BFF's `/stacks/*` forwarding surface.
 *
 * The runtime owns persistence, tenant/project access, lifecycle rules and the
 * operation ledger. The client registry is `@Global()`; `StacksClientsPort`
 * binds it to the single registry with `useExisting`.
 */
export class StacksModule extends createModuleContext({
    controllers: [StacksController],
    providers: [
        {
            provide: StacksClientsPort,
            useExisting: ServiceClientRegistry,
        },
        { provide: StacksService, useClass: StacksService.live },
    ],
}) {}
