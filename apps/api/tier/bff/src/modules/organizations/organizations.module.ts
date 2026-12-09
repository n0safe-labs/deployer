import { createModuleContext } from '@deployer/nest-effect'

import { OrganizationsController } from './controllers/organizations.controller'
import { OrganizationsService } from './services/organizations.service'

/**
 * Organizations (tenancy): the shell's switcher, the members screen and the invitation flow.
 *
 * The identity client is NOT declared: it comes from the `@Global()` `ServiceClientModule`, like
 * every reader in this tier. This module declares only the reader and controller it owns.
 */
export class OrganizationsModule extends createModuleContext({
    controllers: [OrganizationsController],
    providers: [
        {
            provide: OrganizationsService,
            useClass: OrganizationsService.live,
        },
    ],
}) {}
