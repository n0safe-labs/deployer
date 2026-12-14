import { createModuleContext } from '@deployer/nest-effect'

import { EnvironmentDiffController } from './controllers/environment-diff.controller'
import { EnvironmentDiffService } from './services/environment-diff.service'

/**
 * Environment divergence diff (E03-B) — composes the project service's
 * reads at the edge.
 *
 * The project service owns every read and its access decision; this module
 * only authenticates, delegates access, forwards the caller's credentials
 * through the global service-client registry (`ServiceClients`), and runs
 * the pure diff over what was actually read.
 */
export class EnvironmentDiffModule extends createModuleContext({
    controllers: [EnvironmentDiffController],
    providers: [
        {
            provide: EnvironmentDiffService,
            useClass: EnvironmentDiffService.live,
        },
    ],
    exports: [EnvironmentDiffService],
}) {}
