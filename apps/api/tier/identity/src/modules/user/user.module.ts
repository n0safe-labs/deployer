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

import { ApiKeyDomainModule } from '../api-key/api-key.module'
import { ApprovalDomainModule } from '../approval/approval.module'
import { AuditDomainModule } from '../audit/audit.module'
import { PushDomainModule } from '../push/push.module'
import { RoleDomainModule } from '../role/role.module'
import { StepUpDomainModule } from '../step-up/step-up.module'

import { UserController } from './controllers/user.controller'
import { UserRepository } from './repositories/user.repository'
import { GrantsService } from './services/grants.service'
import { UserSecurityService } from './services/user-security.service'
import { UserService } from './services/user.service'

/**
 * The user domain.
 *
 * `UserService`, `UserSecurityService` and `UserRepository` are constants provided here; the
 * repository reads `DatabasePort` and the services read the repository from the Effect context when
 * a method runs.
 */
export class UserDomainModule extends createModuleContext(
    {
        controllers: [UserController],
        imports: [
            StepUpDomainModule,
            RoleDomainModule,
            AuditDomainModule,
            ApprovalDomainModule,
            ApiKeyDomainModule,
            PushDomainModule,
        ],
        providers: [
            // Every collaborator is yielded per operation, so the service is a plain class.
            { provide: UserService, useClass: UserService.live },
            {
                provide: UserRepository,
                useFactory: (
                    services: ServiceClientRegistry,
                    secrets: PlatformSecretShape
                ) =>
                    new UserRepository.live(
                        new PeerReads(services, secrets, 'svc-identity')
                    ),
                inject: [ServiceClients, PlatformSecret],
            },
            { provide: GrantsService, useClass: GrantsService.live },
            {
                provide: UserSecurityService,
                useClass: UserSecurityService.live,
            },
        ],
    },
    DatabasePort
) {}
