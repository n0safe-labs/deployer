import { createModuleContext } from '@deployer/nest-effect'
import { ServiceClientRegistry } from '@deployer/shared/server'

import { FeatureFlagController } from './controllers/feature-flag.controller'
import { FlagsClientsPort } from './flags.clients.port'
import { FeatureFlagService } from './services/feature-flag.service'

/**
 * Feature flags — `/settings/flags`.
 *
 * The runtime owns the flag rows and audit trail; this module is the edge's
 * screen composition, forwarding to the runtime through the shared client
 * registry bound with `useExisting`.
 */
export class FlagsModule extends createModuleContext({
    controllers: [FeatureFlagController],
    providers: [
        {
            provide: FlagsClientsPort,
            useExisting: ServiceClientRegistry,
        },
        { provide: FeatureFlagService, useClass: FeatureFlagService.live },
    ],
}) {}
