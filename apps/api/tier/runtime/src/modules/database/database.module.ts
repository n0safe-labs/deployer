import {
    createModuleContext,
    effectHostProvider,
    serviceLifecycle,
} from '@deployer/nest-effect'
import { ProjectCoreModule } from '@deployer/shared/core/modules/project/project-core.module'

import { RuntimeDb } from '../../core/database/runtime-db'

import { DatabaseController } from './controllers/database.controller'
import { ManagedDatabaseStore } from './repositories/managed-database.repository'
import {
    DatabaseBackupScheduler,
    DatabaseBackupService,
} from './services/database-backup.service'
import { ManagedDatabaseService } from './services/managed-database.service'

/**
 * Managed databases (FEAT-006) and scheduled backups (FEAT-012).
 *
 * `DockerEngine` is global (registered by `CoreDockerModule` at boot), so this
 * module consumes it in its handlers instead of owning a docker client. Access
 * checks need `ProjectCoreModule`; the store yields the global runtime database.
 */
export class DatabaseDomainModule extends createModuleContext({
    imports: [ProjectCoreModule],
    controllers: [DatabaseController],
    providers: [
        effectHostProvider(),
        { provide: RuntimeDb, useValue: RuntimeDb.live },
        {
            provide: ManagedDatabaseStore,
            useValue: ManagedDatabaseStore.live,
        },
        {
            provide: ManagedDatabaseService,
            useValue: ManagedDatabaseService.live,
        },
        {
            provide: DatabaseBackupService,
            useValue: DatabaseBackupService.live,
        },
        {
            provide: DatabaseBackupScheduler,
            useValue: DatabaseBackupScheduler.live,
        },
        serviceLifecycle(DatabaseBackupScheduler),
    ],
    exports: [],
}) {}
