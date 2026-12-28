import {
    createModuleContext,
    effectHostProvider,
    serviceLifecycle,
} from '@deployer/nest-effect'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import { NodeConfigSnapshot } from '@deployer/shared/core/modules/node-state/node-config.snapshot'
import type { NodeConfigSnapshotShape } from '@deployer/shared/core/modules/node-state/node-config.snapshot'
import { NodeStateModule } from '@deployer/shared/core/modules/node-state/node-state.module'
import { PeerReads } from '@deployer/shared/core/modules/peer-reads/index'
import { RuntimeProjectAccessModule } from '../../core/project-access/runtime-project-access.module'
import {
    isWorkerProcess,
    ServiceClients,
    type ServiceClientRegistry,
} from '@deployer/shared/server'

import { BackupDestinationModule } from '../../core/backup/backup-destination.module'
import { BackupEncryptionModule } from '../../core/backup/backup-encryption.module'

import { DatabaseImportController } from './controllers/database-import.controller'
import { DatabaseController } from './controllers/database.controller'
import { HaController } from './controllers/ha.controller'
import { PitrController } from './controllers/pitr.controller'
import { PlatformDbBackupController } from './controllers/platform-db-backup.controller'
import { PlatformDbBackupConfig } from './platform-db-backup/platform-db-backup.config'
import { PlatformDbBackupConfigPort } from './platform-db-backup/platform-db-backup.ports'
import { DatabaseDependencyStore } from './repositories/database-dependency.repository'
import { DatabaseImportStore } from './repositories/database-import.repository'
import { DatabaseOperationStore } from './repositories/database-operation.repository'
import { HaStore } from './repositories/ha.repository'
import {
    ManagedDatabaseStore,
    ManagedDatabaseStoreImpl,
} from './repositories/managed-database.repository'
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
 * checks need `RuntimeProjectAccessModule`; the platform backup reads the same environment
 * and node snapshot the global pool uses, and writes to its own
 * `deployer-db-backups` volume.
 */
export class DatabaseDomainModule extends createModuleContext(
    {
        imports: [
            DatabaseModule,
            CoreDockerModule,
            RuntimeProjectAccessModule,
            EnvModule,
            NodeStateModule,
            BackupDestinationModule,
            BackupEncryptionModule,
        ],
        controllers: [
            DatabaseController,
            DatabaseImportController,
            PitrController,
            HaController,
            PlatformDbBackupController,
        ],
        providers: [
            effectHostProvider(),
            {
                provide: ManagedDatabaseStore,
                useFactory: (
                    services: ServiceClientRegistry,
                    secrets: PlatformSecretShape
                ) =>
                    new ManagedDatabaseStoreImpl(
                        new PeerReads(services, secrets, 'svc-runtime')
                    ),
                inject: [ServiceClients, PlatformSecret],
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
                provide: HaService,
                useClass: HaService.live,
            },
            {
                provide: HaReconciler,
                useClass: HaReconciler.live,
            },
            // HA reconciliation lifecycle runs only in the standalone runtime worker.
            ...(isWorkerProcess('execution')
                ? [serviceLifecycle(HaReconciler)]
                : []),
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
            // PITR scheduling lifecycle runs only in the standalone runtime worker.
            ...(isWorkerProcess('execution')
                ? [serviceLifecycle(PitrScheduler)]
                : []),
            {
                provide: DatabaseBackupService,
                useValue: DatabaseBackupService.live,
            },
            {
                provide: DatabaseBackupScheduler,
                useValue: DatabaseBackupScheduler.live,
            },
            // Backup scheduling lifecycle runs only in the standalone runtime worker.
            ...(isWorkerProcess('execution')
                ? [serviceLifecycle(DatabaseBackupScheduler)]
                : []),
            {
                provide: DatabaseBackupDrillService,
                useClass: DatabaseBackupDrillService.live,
            },
            {
                provide: DatabaseBackupDrillScheduler,
                useValue: DatabaseBackupDrillScheduler.live,
            },
            // Backup drill scheduling lifecycle runs only in the standalone runtime worker.
            ...(isWorkerProcess('execution')
                ? [serviceLifecycle(DatabaseBackupDrillScheduler)]
                : []),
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
            // Platform database backup scheduling lifecycle runs only in the standalone runtime worker.
            ...(isWorkerProcess('execution')
                ? [serviceLifecycle(PlatformDbBackupScheduler)]
                : []),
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
            DatabasePreDeploySnapshotService,
            DatabaseBackupService,
        ],
    },
    DatabasePort
) {}
