import { createModuleContext } from '@deployer/nest-effect'

import { EnvironmentPauseController } from './controllers/environment-pause.controller'
import { BffEnvironmentPauseService } from './services/environment-pause.service'

/**
 * Environment pause/resume at the edge (E03).
 *
 * The service forwards to the project tier's pause router through the
 * global `ServiceClients` (provided by the global client module, like
 * `ProjectsTransferService`), so this module declares no store and no
 * database context of its own. Registration in the BFF root module is the
 * primary's one-line wiring (see `docs/feature-wave/E03-A-pause-notes.md`).
 */
export class EnvironmentPauseModule extends createModuleContext({
    controllers: [EnvironmentPauseController],
    providers: [
        {
            provide: BffEnvironmentPauseService,
            useClass: BffEnvironmentPauseService.live,
        },
    ],
    exports: [BffEnvironmentPauseService],
}) {}
