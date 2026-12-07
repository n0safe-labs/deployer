import { createModuleContext } from '@deployer/nest-effect'

import { DatabasePort } from '@identity/core/database/database.port'

import { ApprovalDomainModule } from '../approval/approval.module'
import { AuditDomainModule } from '../audit/audit.module'
import { RoleDomainModule } from '../role/role.module'
import { StepUpDomainModule } from '../step-up/step-up.module'

import { UserController } from './controllers/user.controller'
import { UserRepository } from './repositories/user.repository'
import {
    GrantsService,
    type GrantsServiceShape,
} from './services/grants.service'
import { UserSecurityService } from './services/user-security.service'
import { UserService } from './services/user.service'

import type { UserRepositoryShape } from './repositories/user.repository'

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
        ],
        providers: [
            // The service takes its repository and the only role writer as constructor arguments
            // (see the class doc).
            {
                provide: UserService,
                useFactory: (
                    users: UserRepositoryShape,
                    grants: GrantsServiceShape
                ) => new UserService.live(users, grants),
                inject: [UserRepository, GrantsService],
            },
            { provide: UserRepository, useClass: UserRepository.live },
            { provide: GrantsService, useClass: GrantsService.live },
            {
                provide: UserSecurityService,
                useClass: UserSecurityService.live,
            },
        ],
    },
    DatabasePort
) {}
