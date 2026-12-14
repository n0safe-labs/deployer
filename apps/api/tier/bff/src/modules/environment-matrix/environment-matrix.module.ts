import { createModuleContext } from '@deployer/nest-effect'

import { EnvironmentMatrixController } from './controllers/environment-matrix.controller'
import { EnvironmentMatrixService } from './services/environment-matrix.service'

/**
 * Environment override matrix (E03-C) — the edge over the project service's
 * matrix contract.
 *
 * The project service owns every rule behind these procedures (defaults,
 * overrides, typed refusals, secret masking); this module only
 * authenticates, delegates the access decision, and forwards the call with
 * the caller's credentials through the global service-client registry
 * (`ServiceClients`), exactly like the projects transfer service.
 */
export class EnvironmentMatrixModule extends createModuleContext({
    controllers: [EnvironmentMatrixController],
    providers: [
        {
            provide: EnvironmentMatrixService,
            useClass: EnvironmentMatrixService.live,
        },
    ],
    exports: [EnvironmentMatrixService],
}) {}
