import { createModuleContext } from '@deployer/nest-effect'
import { CoreDomainModule } from '@deployer/shared/core/modules/domain/domain.module'

import { ProjectWorkerTasksController } from './controllers/project-worker-tasks.controller'

/**
 * Internal worker task surface for project. `CoreDomainModule` is global and
 * exports `DomainVerificationService`, so the controller resolves it from the
 * effect context without re-providing it.
 */
export class ProjectWorkerTasksModule extends createModuleContext({
    imports: [CoreDomainModule],
    controllers: [ProjectWorkerTasksController],
}) {}
