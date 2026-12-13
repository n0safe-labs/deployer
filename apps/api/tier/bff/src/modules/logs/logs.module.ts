import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { ScreenReadService } from '../../shared/screen-read/services/screen-read.service'

import { LogsController } from './controllers/logs.controller'
import { LogsClientsPort } from './logs.clients.port'
import { LogsService } from './services/logs.service'

/**
 * Cross-service log explorer — the `/logs` screen.
 *
 * The client is not declared here: it comes from the `@Global()`
 * `ServiceClientModule`, and the port is bound to the one registry with
 * `useExisting`. `ScreenReadService` composes the project and runtime reads the
 * screen already uses.
 */
export class LogsModule extends createModuleContext({
    controllers: [LogsController],
    providers: [
        {
            provide: LogsClientsPort,
            useExisting: ServiceClientRegistry,
        },
        { provide: ScreenReadService, useClass: ScreenReadService.live },
        { provide: LogsService, useClass: LogsService.live },
    ],
}) {}
