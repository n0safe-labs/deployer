import { createGlobalModule } from '@deployer/nest-effect'

import { AccessCommandService } from '../commands/client/access.service'
import { AuditCommandService } from '../commands/client/audit.service'
import { BackupsCommandService } from '../commands/client/backups.service'
import { ConfigCommandService } from '../commands/client/config.service'
import { ContainersCommandService } from '../commands/client/containers.service'
import { DatabasesCommandService } from '../commands/client/databases.service'
import { DeclarativeCommandService } from '../commands/client/declarative.service'
import { DeployConfigCommandService } from '../commands/client/deploy-config.service'
import { DeploymentsCommandService } from '../commands/client/deployments.service'
import { DomainsCommandService } from '../commands/client/domains.service'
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
            {
                provide: DomainsCommandService,
                useClass: DomainsCommandService.live,
            },
            {
                provide: DatabasesCommandService,
                useClass: DatabasesCommandService.live,
            },
            {
                provide: DeclarativeCommandService,
                useClass: DeclarativeCommandService.live,
            },
            {
                provide: BackupsCommandService,
                useClass: BackupsCommandService.live,
            },
            {
                provide: AccessCommandService,
                useClass: AccessCommandService.live,
            },
            {
                provide: AuditCommandService,
                useClass: AuditCommandService.live,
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
            DomainsCommandService,
            DatabasesCommandService,
            DeclarativeCommandService,
            BackupsCommandService,
            AccessCommandService,
            AuditCommandService,
        ],
    })
}
