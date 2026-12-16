import { createModuleContext } from '@deployer/nest-effect'
import { AuthModule } from '@deployer/shared/core/modules/auth/auth.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ApiKeyDomainModule } from '../api-key/api-key.module'
import { ApprovalDomainModule } from '../approval/approval.module'
import { AuditDomainModule } from '../audit/audit.module'
import { PushDomainModule } from '../push/push.module'
import { RoleDomainModule } from '../role/role.module'
import { StepUpDomainModule } from '../step-up/step-up.module'

import { RecoveryController } from './controllers/recovery.controller'
import { UserController } from './controllers/user.controller'
import { UserRepository } from './repositories/user.repository'
import { GrantsService } from './services/grants.service'
import { PasswordRecoveryService } from './services/password-recovery.service'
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
        controllers: [UserController, RecoveryController],
        imports: [
            AuthModule,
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
            { provide: UserRepository, useClass: UserRepository.live },
            { provide: GrantsService, useClass: GrantsService.live },
            {
                provide: UserSecurityService,
                useClass: UserSecurityService.live,
            },
            {
                provide: PasswordRecoveryService,
                useClass: PasswordRecoveryService.live,
            },
        ],
    },
    DatabasePort
) {}
