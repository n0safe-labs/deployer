import { createModuleContext } from '@deployer/nest-effect'
import { ProjectionNodeSecretsModule } from '@deployer/shared/core/modules/node-state/projection-node-secrets.module'
import { NodeSecretsProjectionReader } from '@deployer/shared/core/modules/node-state/node-secrets-projection'
import { ServiceClients } from '@deployer/shared/server'

import { EnvModule, EnvService } from '@/config/env/env.module'
import {
    EnvHostnameService,
    HostnameService,
} from '@/core/modules/platform-ingress/services/hostname/hostname.service'
import { PlatformConfigService } from '@/core/modules/platform-ingress/services/platform-config.service'

import { SetupDoneController } from './controllers/setup-done.controller'
import { SetupController } from './controllers/setup.controller'
import { PostSetupDestinationService } from './services/post-setup-destination.service'
import {
    nodeTransport,
    PostSetupVerificationService,
} from './services/post-setup-verification.service'
import { ProjectionSetupState } from './services/projection-setup-state.service'
import { remotePlatformConfigStore } from './services/remote-platform-config.store'
import {
    SetupEnvPort,
    SetupHostnamePort,
    SetupPlatformConfigPort,
    SetupStatePort,
    SetupTransportPort,
} from './setup.ports'

/**
 * Setup wizard surface served by the BFF.
 *
 * The orchestrator owns setup state, initialization and handover. The BFF keeps
 * only DB-free work for the procedures the orchestrator forwards back to the
 * full API: projection-backed setup mutability, SSRF-checked database probing
 * through the orchestrator platform host, local post-setup destination and
 * ingress verification, and a heartbeat-only setup stream (this process runs no
 * local setup initialization). Local state and probes are delegated where the
 * orchestrator answers them without forwarding.
 */
export class SetupModule extends createModuleContext(
    {
        imports: [EnvModule, ProjectionNodeSecretsModule],
        controllers: [SetupController, SetupDoneController],
        providers: [
            { provide: SetupEnvPort, useExisting: EnvService },
            {
                provide: SetupHostnamePort,
                useFactory: (env: EnvService) => new EnvHostnameService(env),
                inject: [EnvService],
            },
            {
                provide: SetupPlatformConfigPort,
                useFactory: (env: EnvService) =>
                    new PlatformConfigService.live(
                        remotePlatformConfigStore,
                        () => env.get('MANAGED_WEB_APP_ENABLED')
                    ),
                inject: [EnvService],
            },
            {
                provide: SetupStatePort,
                useFactory: (projection: NodeSecretsProjectionReader) =>
                    new ProjectionSetupState(projection),
                inject: [NodeSecretsProjectionReader],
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
    },
    ServiceClients
) {}
