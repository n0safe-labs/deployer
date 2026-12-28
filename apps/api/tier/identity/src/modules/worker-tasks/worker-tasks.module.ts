import { createModuleContext } from '@deployer/nest-effect'
import { EnvModule } from '@deployer/shared/config/env/env.module'

import { AnalyticsDomainModule } from '@identity/modules/analytics/analytics.module'
import { AuditDomainModule } from '@identity/modules/audit/audit.module'
import { RoleDomainModule } from '@identity/modules/role/role.module'

import { IdentityWorkerTasksController } from './controllers/identity-worker-tasks.controller'

/**
 * The internal worker task entrypoint for identity-owned scheduled work.
 *
 * Imports the owner modules and exports nothing: the controller only yields the
 * services those modules export, and the global dependencies
 * (`DatabasePort`, `ServiceClients`, `PlatformSecret`, notifications) are
 * provided by the root module's global imports.
 */
export class IdentityWorkerTasksModule extends createModuleContext({
    imports: [
        RoleDomainModule,
        AnalyticsDomainModule,
        AuditDomainModule,
        EnvModule,
    ],
    controllers: [IdentityWorkerTasksController],
}) {}
