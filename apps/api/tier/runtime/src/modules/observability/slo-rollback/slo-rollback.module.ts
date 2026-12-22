import { createModuleContext, serviceLifecycle } from '@deployer/nest-effect'
import { ProjectCoreModule } from '@deployer/shared/core/modules/project/project-core.module'
import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'

import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'

import { DeploymentDomainModule } from '../../deployment/deployment.module'
import { DeploymentRepositoryPort } from '../../deployment/ports/deployment.ports'
import { DeploymentRepository } from '../../deployment/repositories/deployment.repository'
import { DeploymentService } from '../../deployment/services/deployment/deployment.service'

import { SloRollbackController } from './slo-rollback.controller'
import { SloRollbackExecutor } from './slo-rollback.executor'
import { SloRollbackDeploymentPort } from './slo-rollback.ports'
import { SloRollbackRepository } from './slo-rollback.repository'
import { SloRollbackService } from './slo-rollback.service'
import { SloRollbackWorker } from './slo-rollback.worker'

/**
 * SLO burn-rate auto-rollback (I05-1).
 *
 * Self-contained module over the global database, the deployment module's real
 * rollback path and the shared project access checks. Integration can either
 * import this module into `RuntimeServiceModule`/`app.module.ts` or spread its
 * providers/controllers into `ObservabilityModule` (the module is new, so no
 * shared module file was edited here).
 */
export class SloRollbackModule extends createModuleContext({
    imports: [DatabaseModule, DeploymentDomainModule, ProjectCoreModule],
    controllers: [SloRollbackController],
    providers: [
        {
            provide: SloRollbackRepository,
            useFactory: (database: GlobalDatabaseServiceShape) =>
                new SloRollbackRepository(database),
            inject: [GlobalDatabaseService],
        },
        {
            provide: DeploymentRepositoryPort,
            useExisting: DeploymentRepository,
        },
        {
            provide: SloRollbackDeploymentPort,
            useExisting: DeploymentService,
        },
        {
            provide: SloRollbackExecutor,
            useClass: SloRollbackExecutor.live,
        },
        {
            provide: SloRollbackService,
            useFactory: (repository: SloRollbackRepository) =>
                new SloRollbackService.live(repository),
            inject: [SloRollbackRepository],
        },
        {
            provide: SloRollbackWorker,
            useClass: SloRollbackWorker.live,
        },
        serviceLifecycle(SloRollbackWorker),
    ],
    exports: [SloRollbackService, SloRollbackRepository],
}) {}
