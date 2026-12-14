import { createGlobalModule } from '@deployer/nest-effect'

import { DeploymentMode } from './config/deployment-mode'

import type { DeployerConfig } from './config/config'

/**
 * The process-scoped delivery mode.
 *
 * Global because every scope may read it (local status, client auth, setup)
 * and because `assertRequirementsMet` must subtract it from each module's
 * requirements exactly like the API roots subtract their config services.
 */
export function cliRuntimeModule(config: DeployerConfig) {
    return createGlobalModule({
        providers: [
            {
                provide: DeploymentMode,
                useValue: new DeploymentMode.live(config),
            },
        ],
        exports: [DeploymentMode],
    })
}
