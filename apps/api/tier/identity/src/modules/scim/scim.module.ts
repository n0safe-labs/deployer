import { createModuleContext } from '@deployer/nest-effect'
import { AuthModule } from '@deployer/shared/core/modules/auth/auth.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { AuditDomainModule } from '@identity/modules/audit/audit.module'
import { RoleDomainModule } from '@identity/modules/role/role.module'

import { ScimTokenRepository } from './scim-token.repository'
import { ScimTokenService } from './scim-token.service'
import { ScimController } from './scim.controller'
import { ScimRepository } from './scim.repository'
import { ScimService } from './scim.service'

/**
 * SCIM 2.0 provisioning (`SEC-081`).
 *
 * The HTTP controller is the protocol adapter; the Effect services are the policy. `AuthCoreService` is required because
 * a provisioned account is written through Better Auth's internal adapter (the same path the invitation accept uses), so
 * a SCIM-created user signs in exactly like any other.
 */
export class ScimDomainModule extends createModuleContext(
    {
        controllers: [ScimController],
        imports: [AuthModule, AuditDomainModule, RoleDomainModule],
        exports: [
            ScimService,
            ScimRepository,
            ScimTokenService,
            ScimTokenRepository,
        ],
        providers: [
            {
                provide: ScimService,
                useFactory: (repository: ScimRepository['Service']) =>
                    new ScimService.live(repository),
                inject: [ScimRepository],
            },
            {
                provide: ScimTokenService,
                useFactory: (repository: ScimTokenRepository['Service']) =>
                    new ScimTokenService.live(repository),
                inject: [ScimTokenRepository],
            },
            { provide: ScimRepository, useClass: ScimRepository.live },
            {
                provide: ScimTokenRepository,
                useClass: ScimTokenRepository.live,
            },
        ],
    },
    DatabasePort
) {}
