import { createGlobalModule } from '@deployer/nest-effect'

import { AccessCommandService } from '../commands/client/access/access.service'
import { AuditCommandService } from '../commands/client/audit/audit.service'
import { AuditStreamCommandService } from '../commands/client/audit-stream/audit-stream.service'
import { BackupsCommandService } from '../commands/client/backups/backups.service'
import { ConfigCommandService } from '../commands/client/config/config.service'
import { ConfigRepoCommandService } from '../commands/client/config-repo/config-repo.service'
import { ConnectorsCommandService } from '../commands/client/connectors/connectors.service'
import { ContainersCommandService } from '../commands/client/containers/containers.service'
import { DatabasesCommandService } from '../commands/client/databases/databases.service'
import { DeclarativeCommandService } from '../commands/client/declarative/declarative.service'
import { DeployConfigCommandService } from '../commands/client/deploy-config/deploy-config.service'
import { DeploymentsCommandService } from '../commands/client/deployments/deployments.service'
import { DomainsCommandService } from '../commands/client/domains/domains.service'
import { EnvCommandService } from '../commands/client/env/env.service'
import { EventsCommandService } from '../commands/client/events/events.service'
import { FlagsCommandService } from '../commands/client/flags/flags.service'
import { LoginCommandService } from '../commands/client/login/login.service'
import { LogoutCommandService } from '../commands/client/logout/logout.service'
import { MeshCommandService } from '../commands/client/mesh/mesh.service'
import { ProjectsCommandService } from '../commands/client/projects/projects.service'
import { RetentionCommandService } from '../commands/client/retention/retention.service'
import { PeerGrantsCommandService } from '../commands/client/runtime-app/peer-grants.service'
import { SecurityCommandService } from '../commands/client/security/security.service'
import { ServiceAccountsCommandService } from '../commands/client/service-accounts/service-accounts.service'
import { ServiceDraftsCommandService } from '../commands/client/service-drafts/service-drafts.service'
import { ServicesCommandService } from '../commands/client/services/services.service'
import { StacksCommandService } from '../commands/client/stacks/stacks.service'
import { WhoamiCommandService } from '../commands/client/whoami/whoami.service'

import { BffClient } from './bff-client'
import { CredentialStore, credentialPath } from './credential-store'

import type { DeployerConfig } from '../runtime/config/config'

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
                provide: SecurityCommandService,
                useClass: SecurityCommandService.live,
            },
            {
                provide: ServiceAccountsCommandService,
                useClass: ServiceAccountsCommandService.live,
            },
            {
                provide: AuditCommandService,
                useClass: AuditCommandService.live,
            },
            {
                provide: ConfigRepoCommandService,
                useClass: ConfigRepoCommandService.live,
            },
            {
                provide: StacksCommandService,
                useClass: StacksCommandService.live,
            },
            {
                provide: FlagsCommandService,
                useClass: FlagsCommandService.live,
            },
            {
                provide: ServiceDraftsCommandService,
                useClass: ServiceDraftsCommandService.live,
            },
            {
                provide: ConnectorsCommandService,
                useClass: ConnectorsCommandService.live,
            },
            {
                provide: RetentionCommandService,
                useClass: RetentionCommandService.live,
            },
            {
                provide: AuditStreamCommandService,
                useClass: AuditStreamCommandService.live,
            },
            {
                provide: PeerGrantsCommandService,
                useClass: PeerGrantsCommandService.live,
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
            SecurityCommandService,
            ServiceAccountsCommandService,
            AuditCommandService,
            ConfigRepoCommandService,
            StacksCommandService,
            FlagsCommandService,
            ServiceDraftsCommandService,
            ConnectorsCommandService,
            RetentionCommandService,
            AuditStreamCommandService,
            PeerGrantsCommandService,
        ],
    })
}
