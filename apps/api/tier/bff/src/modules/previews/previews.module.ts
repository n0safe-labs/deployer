import { createModuleContext } from '@deployer/nest-effect'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { GitConnectionsController } from './controllers/git-connections.controller'
import { PreviewsController } from './controllers/previews.controller'
import { PreviewsClientsPort } from './previews.clients.port'
import { GitConnectionsService } from './services/git-connections.service'
import { PreviewsService } from './services/previews.service'

/**
 * Previews — Settings → Integrations → Git and the `/previews` screens.
 *
 * Declares the readers it consumes, like every module in this tier. The clients
 * are NOT declared: they come from the `@Global()` `ServiceClientModule`; the
 * port is bound to the one registry with `useExisting`.
 *
 * There is no database here on purpose: fleet owns the connection, preview and
 * status-check rows, and this module is a delegation surface for them.
 */
export class PreviewsModule extends createModuleContext({
    controllers: [GitConnectionsController, PreviewsController],
    providers: [
        { provide: PreviewsClientsPort, useExisting: ServiceClientRegistry },
        {
            provide: GitConnectionsService,
            useClass: GitConnectionsService.live,
        },
        { provide: PreviewsService, useClass: PreviewsService.live },
    ],
}) {}
