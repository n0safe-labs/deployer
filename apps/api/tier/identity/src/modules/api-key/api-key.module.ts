import { createModuleContext } from '@deployer/nest-effect'
import { AuthModule } from '@deployer/shared/core/modules/auth/auth.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { AuditDomainModule } from '@identity/modules/audit/audit.module'
import { StepUpDomainModule } from '@identity/modules/step-up/step-up.module'

import { ApiKeyController } from './api-key.controller'
import { ApiKeyRepository } from './api-key.repository'
import { ApiKeyService } from './api-key.service'
import { SecurityPolicyController } from './security-policy.controller'
import { SecurityPolicyService } from './security-policy.service'

/** The account's own API keys (`AUTH-021`): minting with a capability ceiling, listing, revoking. */
export class ApiKeyDomainModule extends createModuleContext(
    {
        controllers: [ApiKeyController, SecurityPolicyController],
        imports: [AuthModule, AuditDomainModule, StepUpDomainModule],
        providers: [
            {
                provide: ApiKeyService,
                useFactory: (repository: ApiKeyRepository['Service']) =>
                    new ApiKeyService.live(repository),
                inject: [ApiKeyRepository],
            },
            { provide: ApiKeyRepository, useClass: ApiKeyRepository.live },
            {
                provide: SecurityPolicyService,
                useClass: SecurityPolicyService.live,
            },
        ],
        // The DSAR admin read is composed by UserService; the repository stays private.
        exports: [ApiKeyService],
    },
    DatabasePort
) {}
