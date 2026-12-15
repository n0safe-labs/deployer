import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { AuditDomainModule } from '@identity/modules/audit/audit.module'
import { RoleDomainModule } from '@identity/modules/role/role.module'
import { ScimDomainModule } from '@identity/modules/scim/scim.module'

import { SsoController } from './controllers/sso.controller'
import { SsoRepository } from './sso.repository'
import { SsoService } from './sso.service'

/**
 * Enterprise SSO/OIDC (`SEC-080`).
 *
 * The module owns the provider rows and the admin surface. `RoleService` is imported because a claim mapping must name a
 * real platform role — the picker and the writer share one catalogue. `ScimDomainModule` supplies the token service the
 * same screen uses; it does not import this module, so there is no cycle.
 *
 * The auth runtime does NOT get providers from here per request: the boot loader reads enabled rows, opens their sealed
 * secrets and passes them to `betterAuthFactory`. A save says "restart to apply" rather than pretending the running
 * instance changed.
 */
export class SsoDomainModule extends createModuleContext(
    {
        controllers: [SsoController],
        imports: [AuditDomainModule, RoleDomainModule, ScimDomainModule],
        exports: [SsoService, SsoRepository],
        providers: [
            {
                provide: SsoService,
                useFactory: (repository: SsoRepository['Service']) =>
                    new SsoService.live(repository),
                inject: [SsoRepository],
            },
            { provide: SsoRepository, useClass: SsoRepository.live },
        ],
    },
    DatabasePort
) {}
