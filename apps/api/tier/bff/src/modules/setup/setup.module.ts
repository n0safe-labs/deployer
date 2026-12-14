import { createModuleContext } from '@deployer/nest-effect'

import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import { CorePlatformIngressModule } from '@deployer/shared/core/modules/platform-ingress/platform-ingress.module'
import { HostnameService } from '@deployer/shared/core/modules/platform-ingress/services/hostname/hostname.service'
import { PlatformConfigService } from '@deployer/shared/core/modules/platform-ingress/services/platform-config.service'
import { CoreReachabilityModule } from '@deployer/shared/core/modules/reachability/core-reachability.module'
import { CoreInitializationModule } from '@deployer/shared/core/modules/setup/initialization.module'

import { SetupDoneController } from './controllers/setup-done.controller'
import { SetupController } from './controllers/setup.controller'
import { PostSetupDestinationService } from './services/post-setup-destination.service'
import {
    nodeTransport,
    PostSetupVerificationService,
} from './services/post-setup-verification.service'
import {
    SetupEnvPort,
    SetupHostnamePort,
    SetupPlatformConfigPort,
    SetupTransportPort,
} from './setup.ports'

/**
 * The setup wizard's heavy backend, served by bff UNTIL the orchestrator/setup app owns it.
 *
 * See `README.md` in this folder: what moved, why, and the cutover plan.
 *
 * Wire surface (the orchestrator's `wizard.controller.ts` forwards these to `SETUP_API_URL`):
 *   `/setup/state`, `/setup/node-status`, `/setup/probe/database`, `/setup/trigger`, `/setup/stream`,
 *   `/setup/post-setup/hints` (+ `/dismiss`), `/setup/post-setup/destination`,
 *   `/setup/post-setup/verification` (+ `/stream`), and the plain page `/setup/done`.
 *
 * `EnvModule` and `CorePlatformIngressModule` are imported explicitly: the post-setup services inject
 * `EnvService`, `HostnameService` and `PlatformConfigService`, and a module cannot rely on a registration
 * that happens to exist elsewhere. (Both ingress providers are `@Global()`; the explicit import keeps this
 * module assemblable on its own.)
 */
export class SetupModule extends createModuleContext({
    imports: [
        CoreInitializationModule,
        CoreReachabilityModule,
        CorePlatformIngressModule,
        EnvModule,
    ],
    controllers: [SetupController, SetupDoneController],
    // Each port is bound to the Promise provider that owns it; the two services are stateless constants over those ports.
    providers: [
        { provide: SetupEnvPort, useExisting: EnvService },
        { provide: SetupHostnamePort, useExisting: HostnameService },
        {
            provide: SetupPlatformConfigPort,
            useExisting: PlatformConfigService,
        },
        { provide: SetupTransportPort, useValue: nodeTransport },
        {
            provide: PostSetupDestinationService,
            useClass: PostSetupDestinationService.live,
        },
        {
            provide: PostSetupVerificationService,
            useClass: PostSetupVerificationService.live,
        },
    ],
}) {}
