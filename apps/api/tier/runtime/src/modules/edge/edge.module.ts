import { createModuleContext } from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { ProjectCoreModule } from '@deployer/shared/core/modules/project/project-core.module'

import { RuntimeDb } from '../../core/database/runtime-db'

import { EdgeFunctionController } from './controllers/edge-function.controller'
import { EdgeFunctionProviderPort } from './edge.provider'
import { EdgeFunctionRepository } from './repositories/edge-function.repository'
import { EdgeFunctionService } from './services/edge-function.service'

/**
 * Edge functions: definitions, version snapshots and the deploy/rollback ledger.
 *
 * The provider is a port with a live HTTP adapter; a module-level swap (or an
 * absent credential set) changes the outcome, never the definition's stored
 * state. `ProjectCoreModule` supplies the project-access rule every procedure
 * delegates to.
 *
 * Register in `apps/api/tier/runtime/src/app.module.ts` beside `AutomationModule`.
 */
export class EdgeModule extends createModuleContext({
    imports: [DatabaseModule, ProjectCoreModule],
    controllers: [EdgeFunctionController],
    providers: [
        { provide: RuntimeDb, useValue: RuntimeDb.live },
        {
            provide: EdgeFunctionRepository,
            useClass: EdgeFunctionRepository.live,
        },
        {
            provide: EdgeFunctionProviderPort,
            useClass: EdgeFunctionProviderPort.live,
        },
        { provide: EdgeFunctionService, useClass: EdgeFunctionService.live },
    ],
}) {}
