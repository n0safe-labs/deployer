import { createModuleContext } from '@deployer/nest-effect'

import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { PeerReads } from '@deployer/shared/core/modules/peer-reads/index'
import {
    ServiceClients,
    type ServiceClientRegistry,
} from '@deployer/shared/server'
import { AuditDomainModule } from '@identity/modules/audit/audit.module'
import { StepUpDomainModule } from '@identity/modules/step-up/step-up.module'

import { RoleController } from './controllers/role.controller'
import { InvitationController } from './invitations/controllers/invitation.controller'
import { EmailOutboxRepository } from './invitations/email/email-outbox.repository'
import { EmailOutboxService } from './invitations/email/email-outbox.service'
import { InvitationRepository } from './invitations/invitation.repository'
import { InvitationService } from './invitations/invitation.service'
import { ProjectAccessService } from './project-access.service'
import { RoleRepository } from './role.repository'
import { RoleService } from './role.service'

/**
 * The role catalogue: reads for the picker, plus the boot-time seed that keeps the built-in roles in sync with
 * `SYSTEM_ROLES_TABLE`. The seed itself lives in `RoleSeedModule`: it runs on Nest's `OnApplicationBootstrap`, not in
 * a request context.
 */
export class RoleDomainModule extends createModuleContext(
    {
        controllers: [RoleController, InvitationController],
        imports: [AuditDomainModule, StepUpDomainModule],
        exports: [
            RoleService,
            RoleRepository,
            InvitationService,
            EmailOutboxService,
            EmailOutboxRepository,
        ],
        providers: [
            // The service takes its repository as a constructor argument (see the class doc).
            {
                provide: RoleService,
                useFactory: (repository: RoleRepository['Service']) =>
                    new RoleService.live(repository),
                inject: [RoleRepository],
            },
            {
                provide: InvitationService,
                useFactory: (
                    repository: InvitationRepository['Service'],
                    mailer: EmailOutboxService['Service']
                ) => new InvitationService.live(repository, mailer),
                inject: [InvitationRepository, EmailOutboxService],
            },
            {
                provide: EmailOutboxService,
                useFactory: (repository: EmailOutboxRepository['Service']) =>
                    new EmailOutboxService.live(repository),
                inject: [EmailOutboxRepository],
            },
            {
                provide: EmailOutboxRepository,
                useClass: EmailOutboxRepository.live,
            },
            { provide: RoleRepository, useClass: RoleRepository.live },
            {
                provide: ProjectAccessService,
                useFactory: (
                    services: ServiceClientRegistry,
                    secrets: PlatformSecretShape
                ) =>
                    new ProjectAccessService.live(
                        new PeerReads(services, secrets, 'svc-identity')
                    ),
                inject: [ServiceClients, PlatformSecret],
            },
            {
                provide: InvitationRepository,
                useClass: InvitationRepository.live,
            },
        ],
    },
    DatabasePort
) {}
