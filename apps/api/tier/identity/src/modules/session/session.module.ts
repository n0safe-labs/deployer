import { createModuleContext } from '@deployer/nest-effect'
import { AuthModule } from '@deployer/shared/core/modules/auth/auth.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { IdentityInternalController } from './controllers/identity-internal.controller'
import { IdentityInternalService } from './services/identity-internal.service'

/**
 * The session peer surface: how a process that does not hold the auth rows resolves
 * one credential (the identity service is the only Better Auth server after cutover).
 *
 * The module provides its own service and declares `DatabasePort`; `AuthCoreService`
 * reaches the handler from the global auth module. Nothing imports it, so it exports
 * nothing.
 */
export class SessionDomainModule extends createModuleContext(
    {
        // `AuthCoreService` reaches the handler through this import: a global module is visible at
        // the root, but the module's typed Effect context is built from what IT imports.
        imports: [AuthModule],
        controllers: [IdentityInternalController],
        providers: [
            {
                provide: IdentityInternalService,
                useClass: IdentityInternalService.live,
            },
        ],
    },
    DatabasePort
) {}
