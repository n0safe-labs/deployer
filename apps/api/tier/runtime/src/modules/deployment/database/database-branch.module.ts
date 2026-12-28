import {
    createModuleContext,
    effectHostProvider,
    serviceLifecycle,
} from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import { NodeStateModule } from '@deployer/shared/core/modules/node-state/node-state.module'
import { RuntimeProjectAccessModule } from '../../../core/project-access/runtime-project-access.module'
import { isWorkerProcess } from '@deployer/shared/server'

import { DatabaseOperationStore } from '../../database/repositories/database-operation.repository'
import { HaStore } from '../../database/repositories/ha.repository'
import { ManagedDatabaseStore } from '../../database/repositories/managed-database.repository'
import { PitrStore } from '../../database/repositories/pitr.repository'
import { ManagedDatabaseService } from '../../database/services/managed-database/managed-database.service'
import { PitrService } from '../../database/services/pitr/pitr.service'

import { DatabaseBranchController } from './controllers/database-branch.controller'
import { DatabaseBranchStore } from './repositories/database-branch.repository'
import { DatabaseBranchSweeper } from './services/database-branch-sweeper.service'
import { DatabaseBranchService } from './services/database-branch.service'

/**
 * Managed-database branching (B06).
 *
 * `DatabaseDomainModule` does not export its repositories or `PitrService`, and
 * this module must not edit it. It therefore provides the same shipped tags it
 * reuses (`ManagedDatabaseService`, `ManagedDatabaseStore`, `PitrStore`,
 * `PitrService`) and the global `DockerEngine`, `PlatformSecret` and
 * `ProjectAccessService` through the modules that own them. This is the
 * documented coupling: the branch path reads and restores the SAME rows and
 * artifacts the backup/PITR services own instead of creating a second store.
 *
 * `DatabaseBranchService` is exported so the deployment module's preview
 * provisioner can yield it. The sweeper is a `serviceLifecycle` provider, not
 * an `OnModuleInit`.
 */
export class DatabaseBranchModule extends createModuleContext({
    imports: [
        DatabaseModule,
        CoreDockerModule,
        RuntimeProjectAccessModule,
        NodeStateModule,
    ],
    controllers: [DatabaseBranchController],
    providers: [
        effectHostProvider(),
        {
            provide: ManagedDatabaseStore,
            useValue: ManagedDatabaseStore.live,
        },
        {
            provide: DatabaseOperationStore,
            useValue: DatabaseOperationStore.live,
        },
        {
            provide: PitrStore,
            useValue: PitrStore.live,
        },
        {
            // `ManagedDatabaseService`/`PitrService` read the shipped HA
            // replica-set rows; providing the same store keeps the branch path
            // on the shipped HA primitives instead of a second read model.
            provide: HaStore,
            useValue: HaStore.live,
        },
        {
            provide: ManagedDatabaseService,
            useValue: ManagedDatabaseService.live,
        },
        {
            provide: PitrService,
            useClass: PitrService.live,
        },
        {
            provide: DatabaseBranchStore,
            useValue: DatabaseBranchStore.live,
        },
        {
            provide: DatabaseBranchService,
            useClass: DatabaseBranchService.live,
        },
        {
            provide: DatabaseBranchSweeper,
            useClass: DatabaseBranchSweeper.live,
        },
        ...(isWorkerProcess('execution')
            ? [serviceLifecycle(DatabaseBranchSweeper)]
            : []),
    ],
    /**
     * The preview provisioner lives in DeploymentDomainModule and yields
     * `DatabaseBranchService`; these are the shipped tags that service needs, so
     * the importing module's context can satisfy it without a second store.
     */
    exports: [
        DatabaseBranchService,
        DatabaseBranchStore,
        ManagedDatabaseStore,
        ManagedDatabaseService,
        DatabaseOperationStore,
        PitrStore,
        PitrService,
        HaStore,
    ],
}, DatabasePort) {}
