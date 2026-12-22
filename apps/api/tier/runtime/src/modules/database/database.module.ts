import {
    createModuleContext,
    effectHostProvider,
    serviceLifecycle,
} from '@deployer/nest-effect'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import { NodeConfigSnapshot } from '@deployer/shared/core/modules/node-state/node-config.snapshot'
import type { NodeConfigSnapshotShape } from '@deployer/shared/core/modules/node-state/node-config.snapshot'
import { NodeStateModule } from '@deployer/shared/core/modules/node-state/node-state.module'
import { ProjectCoreModule } from '@deployer/shared/core/modules/project/project-core.module'

import { BackupDestinationModule } from '../../core/backup/backup-destination.module'
import { BackupEncryptionModule } from '../../core/backup/backup-encryption.module'
import { RuntimeDb } from '../../core/database/runtime-db'

import { DatabaseImportController } from './controllers/database-import.controller'
import { BackupDestinationAdapterController } from './backup-destination/backup-destination-adapter.controller'
import { BackupDestinationAdapter } from './backup-destination/backup-destination-adapter.service'
import { DatabaseController } from './controllers/database.controller'
import { HaController } from './controllers/ha.controller'
import { ManagedDatabaseNonDockerController } from './controllers/managed-database-non-docker.controller'
import { PitrController } from './controllers/pitr.controller'
import { PlatformDbBackupController } from './controllers/platform-db-backup.controller'
import { PlatformPitrModule } from './platform-db-backup/pitr/platform-pitr.module'
import {
    DatabaseOperationReaper,
    DatabaseOperationReaperScheduler,
} from './services/operation-reaper/database-operation-reaper.service'
import { PlatformDbBackupConfig } from './platform-db-backup/platform-db-backup.config'
import { PlatformDbBackupConfigPort } from './platform-db-backup/platform-db-backup.ports'
import { DatabaseDependencyStore } from './repositories/database-dependency.repository'
import { DatabaseImportStore } from './repositories/database-import.repository'
import { DatabaseOperationStore } from './repositories/database-operation.repository'
import { HaStore } from './repositories/ha.repository'
import { ManagedDatabaseStore } from './repositories/managed-database.repository'
import { PitrStore } from './repositories/pitr.repository'
import {
    DatabaseBackupDrillScheduler,
    DatabaseBackupDrillService,
} from './services/database-backup-drill/database-backup-drill.service'
import {
    DatabaseBackupScheduler,
    DatabaseBackupService,
} from './services/database-backup.service'
import { DatabaseImportJobs } from './services/database-import-jobs.service'
import { DatabaseImportService } from './services/database-import/database-import.service'
import { DatabasePreDeploySnapshotService } from './services/database-pre-deploy-snapshot.service'
import { HaReconciler } from './services/ha-reconciler/ha-reconciler.service'
import { HaService } from './services/ha/ha.service'
import { ManagedDatabaseLifecycleService } from './services/managed-database-lifecycle/managed-database-lifecycle.service'
import { ManagedDatabaseService } from './services/managed-database/managed-database.service'
import {
    ManagedDatabaseNonDockerRepository,
    ManagedDatabaseNonDockerRepositoryImpl,
    ManagedDatabaseNonDockerSourcePort,
    liveManagedDatabaseNonDockerSource,
} from './services/managed-database-non-docker/managed-database-non-docker.repository'
import { ManagedDatabaseNonDockerReconcileWorker } from './services/managed-database-non-docker/managed-database-non-docker.reconcile.worker'
import { ManagedDatabaseNonDockerLifecycleService } from './services/managed-database-non-docker/managed-database-non-docker.service'
import { PitrScheduler } from './services/pitr-scheduler/pitr-scheduler.service'
import { PitrService } from './services/pitr/pitr.service'
import { PlatformDbBackupScheduler } from './services/platform-db-backup-scheduler/platform-db-backup-scheduler.service'
import { PlatformDbBackupService } from './services/platform-db-backup/platform-db-backup.service'

/**
 * Managed databases (FEAT-006), their scheduled backups (FEAT-012) and the
 * platform's own global-database self-backup.
 *
 * `DockerEngine` is global (registered by `CoreDockerModule` at boot), so this
 * module consumes it in its handlers instead of owning a docker client. Access
 * checks need `ProjectCoreModule`; the platform backup reads the same environment
 * and node snapshot the global pool uses, and writes to its own
 * `deployer-db-backups` volume.
 */
export class DatabaseDomainModule extends createModuleContext({
    imports: [
        DatabaseModule,
        CoreDockerModule,
        ProjectCoreModule,
        EnvModule,
        NodeStateModule,
        BackupDestinationModule,
        BackupEncryptionModule,
        PlatformPitrModule,
    ],
    controllers: [
        DatabaseController,
        DatabaseImportController,
        PitrController,
        HaController,
        PlatformDbBackupController,
        BackupDestinationAdapterController,
        ManagedDatabaseNonDockerController,
    ],
    providers: [
        effectHostProvider(),
        { provide: RuntimeDb, useValue: RuntimeDb.live },
        {
            provide: ManagedDatabaseStore,
            useValue: ManagedDatabaseStore.live,
        },
        {
            provide: DatabaseOperationStore,
            useFactory: () => DatabaseOperationStore.live,
        },
        {
            provide: DatabaseDependencyStore,
            useValue: DatabaseDependencyStore.live,
        },
        {
            provide: PitrStore,
            useValue: PitrStore.live,
        },
        {
            provide: HaStore,
            useValue: HaStore.live,
        },
        {
            provide: DatabaseImportStore,
            useClass: DatabaseImportStore.live,
        },
        {
            provide: ManagedDatabaseService,
            useFactory: () => ManagedDatabaseService.live,
        },
        {
            provide: ManagedDatabaseLifecycleService,
            useValue: ManagedDatabaseLifecycleService.live,
        },
        {
            provide: ManagedDatabaseNonDockerRepository,
            useFactory: (database: GlobalDatabaseServiceShape) =>
                new ManagedDatabaseNonDockerRepositoryImpl(database),
            inject: [GlobalDatabaseService],
        },
        {
            provide: ManagedDatabaseNonDockerSourcePort,
            useFactory: (database: GlobalDatabaseServiceShape) =>
                liveManagedDatabaseNonDockerSource(database),
            inject: [GlobalDatabaseService],
        },
        {
            provide: ManagedDatabaseNonDockerLifecycleService,
            useClass: ManagedDatabaseNonDockerLifecycleService.live,
        },
        {
            provide: ManagedDatabaseNonDockerReconcileWorker,
            useClass: ManagedDatabaseNonDockerReconcileWorker.live,
        },
        serviceLifecycle(ManagedDatabaseNonDockerReconcileWorker),
        {
            provide: BackupDestinationAdapter,
            useClass: BackupDestinationAdapter.live,
        },
        {
            provide: HaService,
            useClass: HaService.live,
        },
        {
            provide: HaReconciler,
            useClass: HaReconciler.live,
        },
        serviceLifecycle(HaReconciler),
        {
            provide: PitrService,
            useClass: PitrService.live,
        },
        {
            provide: DatabaseImportJobs,
            useClass: DatabaseImportJobs.live,
        },
        serviceLifecycle(DatabaseImportJobs),
        {
            provide: DatabaseImportService,
            useClass: DatabaseImportService.live,
        },
        // The deployment workflow yields this through the app-wide Effect
        // context for a pre-deploy snapshot; the database module owns it.
        {
            provide: DatabasePreDeploySnapshotService,
            useClass: DatabasePreDeploySnapshotService.live,
        },
        {
            provide: PitrScheduler,
            useClass: PitrScheduler.live,
        },
        serviceLifecycle(PitrScheduler),
        {
            provide: DatabaseBackupService,
            useValue: DatabaseBackupService.live,
        },
        {
            provide: DatabaseBackupScheduler,
            useValue: DatabaseBackupScheduler.live,
        },
        serviceLifecycle(DatabaseBackupScheduler),
        {
            provide: DatabaseBackupDrillService,
            useClass: DatabaseBackupDrillService.live,
        },
        {
            provide: DatabaseBackupDrillScheduler,
            useValue: DatabaseBackupDrillScheduler.live,
        },
        serviceLifecycle(DatabaseBackupDrillScheduler),
        // The platform's own database: the connection resolver reads
        // MANAGED_GLOBAL_DB_* and the node config, the service owns the dump,
        // the sidecar volume and retention, and the scheduler is opt-in.
        {
            provide: PlatformDbBackupConfigPort,
            useFactory: (env: EnvService, snapshot: NodeConfigSnapshotShape) =>
                new PlatformDbBackupConfig(env, snapshot),
            inject: [EnvService, NodeConfigSnapshot],
        },
        {
            provide: PlatformDbBackupService,
            useClass: PlatformDbBackupService.live,
        },
        {
            provide: PlatformDbBackupScheduler,
            useClass: PlatformDbBackupScheduler.live,
        },
        serviceLifecycle(PlatformDbBackupScheduler),
        {
            provide: DatabaseOperationReaper,
            useClass: DatabaseOperationReaper.live,
        },
        {
            provide: DatabaseOperationReaperScheduler,
            useValue: DatabaseOperationReaperScheduler.live,
        },
        serviceLifecycle(DatabaseOperationReaperScheduler),
    ],
    // Exported for importers that re-provide or yield these tags (the branch
    // module in deployment/database re-provides the same shipped tags):
    // `ManagedDatabaseService.create` yields `DatabaseOperationStore` (the
    // C08 create ledger row), so the pair must travel together — a module
    // that claims `ManagedDatabaseService` without exporting/providing
    // `DatabaseOperationStore` leaves the requirement unmet.
    exports: [
        ManagedDatabaseService,
        DatabaseOperationStore,
        ManagedDatabaseNonDockerRepository,
        ManagedDatabaseNonDockerSourcePort,
        ManagedDatabaseNonDockerLifecycleService,
    ],
}) {}
