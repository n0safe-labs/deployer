import { createModuleContext } from '@deployer/nest-effect'

import { EnvironmentCloneController } from './controllers/environment-clone.controller'
import { EnvironmentCloneService } from './services/environment-clone.service'

/**
 * Environment clone with include flags (E03-B) — the edge over the project
 * service's clone-manifest contract.
 *
 * The project service owns every rule (admin proof, typed refusals, the
 * copied/skipped manifest); this module only authenticates, delegates the
 * access decision, and forwards the call with the caller's credentials
 * through the global service-client registry (`ServiceClients`), exactly
 * like the projects transfer service.
 */
export class EnvironmentCloneModule extends createModuleContext({
    controllers: [EnvironmentCloneController],
    providers: [
        {
            provide: EnvironmentCloneService,
            useClass: EnvironmentCloneService.live,
        },
    ],
    exports: [EnvironmentCloneService],
}) {}
