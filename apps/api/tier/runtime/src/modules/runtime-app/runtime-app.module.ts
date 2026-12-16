import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import { createModuleContext } from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'

import { BackupDestinationModule } from '../../core/backup/backup-destination.module'
import { RuntimeDb } from '../../core/database/runtime-db'
import { DatabaseDependencyStore } from '../database/repositories/database-dependency.repository'
import { DatabaseBackupService } from '../database/services/database-backup.service'
import { ManagedDatabaseLifecycleService } from '../database/services/managed-database-lifecycle/managed-database-lifecycle.service'
import { DatabaseBranchModule } from '../deployment/database/database-branch.module'
import { BucketCredentialIssuerPort } from '../deployment/storage/buckets/bucket-credential-issuer.port'
import { BucketS3Transport } from '../deployment/storage/buckets/bucket-s3-transport.port'
import { createMinioAdminClient } from '../deployment/storage/buckets/minio-admin/minio-admin.client'
import { ObjectStorageConfigPort } from '../deployment/storage/buckets/object-storage-config.port'
import {
    resolveObjectStorageConfig,
    type ObjectStorageConfig,
} from '../deployment/storage/buckets/object-storage/object-storage.config'
import { StorageBucketRepository } from '../deployment/storage/buckets/storage-bucket.repository'
import { StorageBucketsModule } from '../deployment/storage/buckets/storage-buckets.module'

import { RuntimeAppController } from './runtime-app.controller'
import { RuntimeAppDatabasesController } from './runtime-app.databases.controller'
import { RuntimeAppEventsController } from './runtime-app.events.controller'
import { RuntimeAppEventsService } from './runtime-app.events.service'
import { RuntimeAppG03Repository } from './runtime-app.g03.repository'
import { RuntimeAppG04Config, liveG04Config } from './runtime-app.g04.config'
import {
    ProcessEnginePort,
    ProcessEnginePortLive,
} from './runtime-app.g04.engine'
import { RuntimeAppG04Repository } from './runtime-app.g04.repository'
import { RuntimeAppJobsController } from './runtime-app.jobs.controller'
import { RuntimeAppJobsService } from './runtime-app.jobs.service'
import { RuntimeAppPortLeasesService } from './runtime-app.port-leases.service'
import { RuntimeAppProcessesController } from './runtime-app.processes.controller'
import { RuntimeAppProcessesService } from './runtime-app.processes.service'
import { RuntimeAppSchedulesController } from './runtime-app.schedules.controller'
import { RuntimeAppSchedulesService } from './runtime-app.schedules.service'
import { RuntimeAppDatabasesService } from './runtime-app.databases.service'
import { RuntimeAppRepository } from './runtime-app.repository'
import { RuntimeAppService } from './runtime-app.service'
import { RuntimeAppStorageController } from './runtime-app.storage.controller'
import { RuntimeAppStorageService } from './runtime-app.storage.service'
import {
    RUNTIME_APP_ACCESS_LOG_CONTROLLERS,
    RUNTIME_APP_ACCESS_LOG_PROVIDERS,
} from './runtime-app.access-log.providers'
import {
    RUNTIME_APP_PEER_CONTROLLERS,
    RUNTIME_APP_PEER_PROVIDERS,
} from './runtime-app.peer.providers'
import {
    RUNTIME_APP_SECRETS_CONTROLLERS,
    RUNTIME_APP_SECRETS_PROVIDERS,
} from './runtime-app.secrets.providers'

/**
 * Dedicated runtime-app route module: delegated workload assertion routes for
 * deployment metadata, config, flags and effective policy plus G03 storage
 * and managed-database app features.
 */
export class RuntimeAppRouteModule extends createModuleContext({
    imports: [
        DatabaseModule,
        DatabaseBranchModule,
        CoreDockerModule,
        StorageBucketsModule,
        BackupDestinationModule,
    ],
    controllers: [
        RuntimeAppController,
        RuntimeAppStorageController,
        RuntimeAppDatabasesController,
        ...RUNTIME_APP_SECRETS_CONTROLLERS,
        RuntimeAppProcessesController,
        RuntimeAppJobsController,
        RuntimeAppSchedulesController,
        RuntimeAppEventsController,
        ...RUNTIME_APP_PEER_CONTROLLERS,
        ...RUNTIME_APP_ACCESS_LOG_CONTROLLERS,
    ],
    providers: [
        {
            provide: RuntimeAppRepository,
            useFactory: (database: GlobalDatabaseServiceShape) =>
                new RuntimeAppRepository.live(database),
            inject: [GlobalDatabaseService],
        },
        {
            provide: RuntimeAppService,
            useClass: RuntimeAppService.live,
        },
        {
            provide: RuntimeAppG03Repository,
            useFactory: (database: GlobalDatabaseServiceShape) =>
                new RuntimeAppG03Repository.live(database),
            inject: [GlobalDatabaseService],
        },
        {
            provide: RuntimeAppG04Repository,
            useFactory: (database: GlobalDatabaseServiceShape) =>
                new RuntimeAppG04Repository.live(database),
            inject: [GlobalDatabaseService],
        },
        {
            provide: RuntimeAppG04Config,
            useFactory: () => liveG04Config({ ...process.env }),
        },
        {
            provide: ProcessEnginePort,
            useFactory: (engine: DockerEngineShape) =>
                new ProcessEnginePortLive(engine),
            inject: [DockerEngine],
        },
        {
            provide: RuntimeAppProcessesService,
            useClass: RuntimeAppProcessesService.live,
        },
        {
            provide: RuntimeAppJobsService,
            useClass: RuntimeAppJobsService.live,
        },
        {
            provide: RuntimeAppSchedulesService,
            useClass: RuntimeAppSchedulesService.live,
        },
        {
            provide: RuntimeAppEventsService,
            useClass: RuntimeAppEventsService.live,
        },
        {
            provide: RuntimeAppPortLeasesService,
            useClass: RuntimeAppPortLeasesService.live,
        },
        {
            provide: RuntimeAppStorageService,
            useClass: RuntimeAppStorageService.live,
        },
        {
            provide: RuntimeAppDatabasesService,
            useClass: RuntimeAppDatabasesService.live,
        },
        // Shipped ports re-provided with the same implementations the bucket
        // module uses; imported module exports are not transitive into this
        // module's Effect context.
        { provide: RuntimeDb, useValue: RuntimeDb.live },
        {
            provide: ObjectStorageConfigPort,
            useFactory: (): ObjectStorageConfig =>
                resolveObjectStorageConfig({ ...process.env }),
        },
        {
            provide: BucketS3Transport,
            useValue: { now: () => new Date() },
        },
        {
            provide: BucketCredentialIssuerPort,
            useFactory: (config: ObjectStorageConfig) =>
                createMinioAdminClient({
                    backend: config.backend,
                    endpoint: config.endpoint,
                    region: config.region,
                    credentials:
                        config.accessKeyId !== null &&
                        config.secretAccessKey !== null
                            ? {
                                  accessKeyId: config.accessKeyId,
                                  secretAccessKey: config.secretAccessKey,
                              }
                            : null,
                }),
            inject: [ObjectStorageConfigPort],
        },
        {
            provide: StorageBucketRepository,
            useValue: StorageBucketRepository.live,
        },
        // `ManagedDatabaseLifecycleService` is not exported by
        // `DatabaseDomainModule`; this module owns the tag plus the shipped
        // dependencies its shape declares (the rotate path uses the store,
        // docker engine, managed database service and operation store).
        {
            provide: ManagedDatabaseLifecycleService,
            useValue: ManagedDatabaseLifecycleService.live,
        },
        {
            provide: DatabaseBackupService,
            useValue: DatabaseBackupService.live,
        },
        {
            provide: DatabaseDependencyStore,
            useValue: DatabaseDependencyStore.live,
        },
        ...RUNTIME_APP_PEER_PROVIDERS,
        ...RUNTIME_APP_ACCESS_LOG_PROVIDERS,
        ...RUNTIME_APP_SECRETS_PROVIDERS,
    ],
    exports: [RuntimeAppService],
}) {}
