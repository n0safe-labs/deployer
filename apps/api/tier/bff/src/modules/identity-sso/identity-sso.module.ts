import { createModuleContext } from '@deployer/nest-effect'

import { IdentitySsoController } from './controllers/identity-sso.controller'
import { IdentitySsoService } from './services/identity-sso.service'

/**
 * Enterprise identity settings: SSO/OIDC providers, the public sign-in picker and SCIM tokens.
 *
 * The identity client comes from the `@Global()` `ServiceClientModule`; this module declares only
 * its own reader and controller.
 */
export class IdentitySsoModule extends createModuleContext({
    controllers: [IdentitySsoController],
    providers: [
        { provide: IdentitySsoService, useClass: IdentitySsoService.live },
    ],
}) {}
