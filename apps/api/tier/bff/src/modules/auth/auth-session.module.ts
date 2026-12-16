import { createModuleContext } from '@deployer/nest-effect'

import { AuthSessionController } from './controllers/auth-session.controller'
import { AuthRecoveryService } from './services/auth-recovery.service'
import { AuthSessionService } from './services/auth-session.service'

/**
 * The caller's own session. One procedure, one reader; the identity client comes
 * from the `@Global()` `ServiceClientModule`, like every other reader in this tier.
 */
export class AuthSessionModule extends createModuleContext({
    controllers: [AuthSessionController],
    providers: [
        {
            provide: AuthSessionService,
            useClass: AuthSessionService.live,
        },
        {
            provide: AuthRecoveryService,
            useClass: AuthRecoveryService.live,
        },
    ],
}) {}
