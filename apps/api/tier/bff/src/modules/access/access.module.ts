import { createModuleContext } from '@deployer/nest-effect'

import { AccessController } from './controllers/access.controller'
import { AccessAuditService } from './services/access-audit/access-audit.service'
import { AccessCredentialsService } from './services/access-credentials/access-credentials.service'
import { AccessDirectoryService } from './services/access-directory.service'
import { AccessRolesService } from './services/access-roles/access-roles.service'

/**
 * Access: people, roles, invitations, API keys and the audit log.
 *
 * The identity client is NOT declared: it comes from the `@Global()` `ServiceClientModule`, like
 * every reader in this tier. This module declares only the readers it owns.
 */
export class AccessModule extends createModuleContext({
    controllers: [AccessController],
    providers: [
        {
            provide: AccessDirectoryService,
            useClass: AccessDirectoryService.live,
        },
        { provide: AccessRolesService, useClass: AccessRolesService.live },
        {
            provide: AccessCredentialsService,
            useClass: AccessCredentialsService.live,
        },
        { provide: AccessAuditService, useClass: AccessAuditService.live },
    ],
}) {}
