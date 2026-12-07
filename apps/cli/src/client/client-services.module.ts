import { createGlobalModule } from '@deployer/nest-effect'

import { ConfigCommandService } from '../commands/client/config.service'
import { ContainersCommandService } from '../commands/client/containers.service'
import { DeployConfigCommandService } from '../commands/client/deploy-config.service'
import { DeploymentsCommandService } from '../commands/client/deployments.service'
import { EnvCommandService } from '../commands/client/env.service'
import { EventsCommandService } from '../commands/client/events.service'
import { LoginCommandService } from '../commands/client/login.service'
import { LogoutCommandService } from '../commands/client/logout.service'
import { MeshCommandService } from '../commands/client/mesh.service'
import { ProjectsCommandService } from '../commands/client/projects.service'
import { ServicesCommandService } from '../commands/client/services.service'
import { WhoamiCommandService } from '../commands/client/whoami.service'

import { BffClient } from './bff-client'
import { CredentialStore, credentialPath } from './credential-store'

import type { DeployerConfig } from '../runtime/config'

/** Effect services for client-mode auth; command classes are registered elsewhere. */
export function clientServicesModule(config: DeployerConfig) {
    return createGlobalModule({
        providers: [
            {
                provide: CredentialStore,
                useFactory: () =>
                    new CredentialStore.live({
                        path: credentialPath(config.configDir),
                        env: config.rawEnv,
                        defaultApiUrl: config.endpoints.bffUrl,
                    }),
            },
            {
                provide: BffClient,
                useClass: BffClient.live,
            },
            {
                provide: ProjectsCommandService,
                useClass: ProjectsCommandService.live,
            },
            {
                provide: ServicesCommandService,
                useClass: ServicesCommandService.live,
            },
            {
                provide: DeploymentsCommandService,
                useClass: DeploymentsCommandService.live,
            },
            {
                provide: DeployConfigCommandService,
                useClass: DeployConfigCommandService.live,
            },
            {
                provide: ConfigCommandService,
                useClass: ConfigCommandService.live,
            },
            {
                provide: EventsCommandService,
                useClass: EventsCommandService.live,
            },
            {
                provide: ContainersCommandService,
                useClass: ContainersCommandService.live,
            },
            {
                provide: EnvCommandService,
                useClass: EnvCommandService.live,
            },
            {
                provide: MeshCommandService,
                useClass: MeshCommandService.live,
            },
            {
                provide: LoginCommandService,
                useClass: LoginCommandService.live,
            },
            {
                provide: LogoutCommandService,
                useClass: LogoutCommandService.live,
            },
            {
                provide: WhoamiCommandService,
                useClass: WhoamiCommandService.live,
            },
        ],
        exports: [
            CredentialStore,
            BffClient,
            ProjectsCommandService,
            ServicesCommandService,
            DeploymentsCommandService,
            DeployConfigCommandService,
            ConfigCommandService,
            EventsCommandService,
            ContainersCommandService,
            EnvCommandService,
            MeshCommandService,
            LoginCommandService,
            LogoutCommandService,
            WhoamiCommandService,
        ],
    })
}
