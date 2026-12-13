import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { LogDrainsController } from './controllers/log-drains.controller'
import { LogDrainsClientsPort } from './log-drains.clients.port'
import { LogDrainsService } from './services/log-drains.service'

/**
 * Log drains — `/settings/log-drains`.
 *
 * The runtime owns the rows, the queue and the delivery ledger; this module is the
 * edge's screen composition. The clients port is bound to the one `@Global()`
 * registry with `useExisting`, like every other runtime-backed screen.
 */
export class LogDrainsModule extends createModuleContext({
    controllers: [LogDrainsController],
    providers: [
        {
            provide: LogDrainsClientsPort,
            useExisting: ServiceClientRegistry,
        },
        { provide: LogDrainsService, useClass: LogDrainsService.live },
    ],
}) {}
