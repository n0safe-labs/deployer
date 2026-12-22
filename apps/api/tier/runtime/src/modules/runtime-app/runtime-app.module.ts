import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import { createModuleContext, serviceLifecycle } from '@deployer/nest-effect'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import { TraefikCoreModule } from '@deployer/shared/core/modules/traefik/traefik.module'
import { ServiceClient, type ServiceClientShape } from '@deployer/shared/server'

import { BackupDestinationModule } from '../../core/backup/backup-destination.module'
import { RuntimeDb } from '../../core/database/runtime-db'
import { DatabaseDependencyStore } from '../database/repositories/database-dependency.repository'
import { DatabaseBackupService } from '../database/services/database-backup.service'
import { ManagedDatabaseLifecycleService } from '../database/services/managed-database-lifecycle/managed-database-lifecycle.service'
import { DatabaseBranchModule } from '../deployment/database/database-branch.module'
import { DeploymentDomainModule } from '../deployment/deployment.module'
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
import { ObservabilityModule } from '../observability/observability.module'
import { KubernetesClusterRepository } from '../runners/kubernetes/registry/kubernetes-cluster.repository'
import { KubernetesClusterRegistry } from '../runners/kubernetes/registry/kubernetes-cluster-registry.service'
import { RunnerEnvPort } from '../runners/runners.ports'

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
import { RuntimeAppGcRepository } from './runtime-app.gc.repository'
import { RuntimeAppGcService } from './runtime-app.gc.service'
import { RuntimeAppGcWorker } from './runtime-app.gc.worker'
import {
    AppHealthProbePort,
    AppHealthReportPort,
    NodeAdminHealthProbePort,
    liveHttpAppHealthReportPort,
} from './runtime-app.health-probe.node-gateway'
import { RuntimeAppHealthProbeRepository } from './runtime-app.health-probe.repository'
import { RuntimeAppHealthProbeService } from './runtime-app.health-probe.service'
import { RuntimeAppHealthProbeWorker } from './runtime-app.health-probe.worker'
import { RuntimeAppJobsController } from './runtime-app.jobs.controller'
import {
    JobNodeAdminTransportPort,
    liveJobNodeAdminTransportPort,
} from './runtime-app.jobs.node-transport'
import { RuntimeAppJobsService } from './runtime-app.jobs.service'
import { RuntimeAppJobsWorker } from './runtime-app.jobs.worker'
import { RuntimeAppPortLeasesService } from './runtime-app.port-leases.service'
import { RuntimeAppProcessApprovalPort } from './runtime-app.process-approval.port'
import { RuntimeAppCosignEnforcePort } from './runtime-app.process-cosign.port'
import { RuntimeAppEgressDefaultDenyPort } from './runtime-app.process-egress.port'
import { RuntimeAppProcessPolicyRepository } from './runtime-app.process-policy.repository'
import { RuntimeAppProcessesController } from './runtime-app.processes.controller'
import { RuntimeAppProcessesService } from './runtime-app.processes.service'
import { RuntimeAppScheduleExecutorPort } from './runtime-app.schedule-executors'
import { RuntimeAppScheduleScheduler } from './runtime-app.schedule-scheduler'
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
    RUNTIME_APP_H05_ACCESS_LOG_CONTROLLERS,
    RUNTIME_APP_H05_ACCESS_LOG_PROVIDERS,
} from './runtime-app.h05-access-log.providers'
import {
    RUNTIME_APP_H05_COLLECTORS_CONTROLLERS,
    RUNTIME_APP_H05_COLLECTORS_PROVIDERS,
} from './runtime-app.h05-collectors.providers'
import { RUNTIME_APP_H05_LOG_DRAIN_PROVIDERS } from './runtime-app.h05-log-drain.providers'
import {
    RUNTIME_APP_H05_METRICS_CONTROLLERS,
    RUNTIME_APP_H05_METRICS_PROVIDERS,
} from './runtime-app.h05-metrics.providers'
import {
    RUNTIME_APP_CDN_CONTROLLERS,
    RUNTIME_APP_CDN_PROVIDERS,
} from './runtime-app.cdn.providers'
import {
    RUNTIME_APP_DATABASE_CREDENTIALS_CONTROLLERS,
    RUNTIME_APP_DATABASE_CREDENTIALS_PROVIDERS,
} from './runtime-app.database-credentials.providers'
import {
    RUNTIME_APP_GATEWAY_CONTROLLERS,
    RUNTIME_APP_GATEWAY_PROVIDERS,
} from './runtime-app.gateway.providers'
import {
    RUNTIME_APP_NATIVE_VOLUME_SNAPSHOTS_CONTROLLERS,
    RUNTIME_APP_NATIVE_VOLUME_SNAPSHOTS_PROVIDERS,
} from './runtime-app.native-volume-snapshots.providers'
import {
    RUNTIME_APP_NETWORK_CONTROLLERS,
    RUNTIME_APP_NETWORK_PROVIDERS,
} from './runtime-app.network.providers'
import {
    RUNTIME_APP_PEER_CONTROLLERS,
    RUNTIME_APP_PEER_PROVIDERS,
} from './runtime-app.peer.providers'
import {
    RUNTIME_APP_PLATFORM_SECRET_BINDINGS_CONTROLLERS,
    RUNTIME_APP_PLATFORM_SECRET_BINDINGS_PROVIDERS,
} from './runtime-app.platform-secret-bindings.providers'
import {
    RUNTIME_APP_SECRETS_CONTROLLERS,
    RUNTIME_APP_SECRETS_PROVIDERS,
} from './runtime-app.secrets.providers'
import { RUNTIME_APP_STEP_UP_VERIFIER_PROVIDERS } from './runtime-app.step-up-verifier.providers'
import {
    RUNTIME_APP_PORTS_CONTROLLERS,
    RUNTIME_APP_SIDECARS_CONTROLLERS,
    RUNTIME_APP_SIDECARS_PROVIDERS,
} from './runtime-app.sidecars.providers'
import {
    RUNTIME_APP_STORAGE_STAT_CONTROLLERS,
    RUNTIME_APP_STORAGE_STAT_PROVIDERS,
} from './runtime-app.storage-stat.providers'
import {
    RUNTIME_APP_VOLUME_BACKUPS_CONTROLLERS,
    RUNTIME_APP_VOLUME_BACKUPS_PROVIDERS,
} from './runtime-app.volume-backups.providers'
import {
    RUNTIME_APP_WEBHOOK_CONTROLLERS,
    RUNTIME_APP_WEBHOOK_PROVIDERS,
    RUNTIME_APP_WEBHOOK_PUBLIC_CONTROLLERS,
} from './runtime-app.webhooks.providers'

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
        DeploymentDomainModule,
        TraefikCoreModule,
        ObservabilityModule,
        EnvModule,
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
        ...RUNTIME_APP_VOLUME_BACKUPS_CONTROLLERS,
        ...RUNTIME_APP_PLATFORM_SECRET_BINDINGS_CONTROLLERS,
        ...RUNTIME_APP_DATABASE_CREDENTIALS_CONTROLLERS,
        ...RUNTIME_APP_NATIVE_VOLUME_SNAPSHOTS_CONTROLLERS,
        ...RUNTIME_APP_STORAGE_STAT_CONTROLLERS,
        ...RUNTIME_APP_NETWORK_CONTROLLERS,
        ...RUNTIME_APP_WEBHOOK_CONTROLLERS,
        ...RUNTIME_APP_WEBHOOK_PUBLIC_CONTROLLERS,
        ...RUNTIME_APP_CDN_CONTROLLERS,
        ...RUNTIME_APP_SIDECARS_CONTROLLERS,
        ...RUNTIME_APP_PORTS_CONTROLLERS,
        ...RUNTIME_APP_GATEWAY_CONTROLLERS,
        ...RUNTIME_APP_H05_METRICS_CONTROLLERS,
        ...RUNTIME_APP_H05_COLLECTORS_CONTROLLERS,
        ...RUNTIME_APP_H05_ACCESS_LOG_CONTROLLERS,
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
            provide: RuntimeAppProcessPolicyRepository,
            useFactory: (database: GlobalDatabaseServiceShape) =>
                new RuntimeAppProcessPolicyRepository.live(database),
            inject: [GlobalDatabaseService],
        },
        { provide: RunnerEnvPort, useExisting: EnvService },
        {
            provide: KubernetesClusterRepository,
            useClass: KubernetesClusterRepository.live,
        },
        {
            provide: KubernetesClusterRegistry,
            useClass: KubernetesClusterRegistry.live,
        },
        {
            provide: RuntimeAppScheduleExecutorPort,
            useFactory: () => new RuntimeAppScheduleExecutorPort.live(),
        },
        {
            provide: RuntimeAppScheduleScheduler,
            useClass: RuntimeAppScheduleScheduler.live,
        },
        serviceLifecycle(RuntimeAppScheduleScheduler),
        {
            provide: RuntimeAppJobsWorker,
            useClass: RuntimeAppJobsWorker.live,
        },
        {
            provide: JobNodeAdminTransportPort,
            useFactory: () => liveJobNodeAdminTransportPort(),
        },
        serviceLifecycle(RuntimeAppJobsWorker),
        {
            provide: RuntimeAppGcRepository,
            useFactory: (database: GlobalDatabaseServiceShape) =>
                new RuntimeAppGcRepository.live(database),
            inject: [GlobalDatabaseService],
        },
        {
            provide: RuntimeAppGcService,
            useFactory: () =>
                new RuntimeAppGcService.live({
                    localNodeId:
                        process.env.MESH_NODE_ID ??
                        process.env.HOSTNAME ??
                        'local',
                }),
        },
        {
            provide: RuntimeAppGcWorker,
            useClass: RuntimeAppGcWorker.live,
        },
        serviceLifecycle(RuntimeAppGcWorker),
        {
            provide: RuntimeAppHealthProbeRepository,
            useFactory: (database: GlobalDatabaseServiceShape) =>
                new RuntimeAppHealthProbeRepository.live(database),
            inject: [GlobalDatabaseService],
        },
        {
            provide: RuntimeAppHealthProbeService,
            useClass: RuntimeAppHealthProbeService.live,
        },
        {
            provide: AppHealthProbePort,
            useFactory: () => new NodeAdminHealthProbePort.live(),
        },
        {
            provide: AppHealthReportPort,
            useFactory: (secrets: PlatformSecretShape) =>
                liveHttpAppHealthReportPort(secrets),
            inject: [PlatformSecret],
        },
        {
            provide: RuntimeAppHealthProbeWorker,
            useClass: RuntimeAppHealthProbeWorker.live,
        },
        serviceLifecycle(RuntimeAppHealthProbeWorker),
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
            provide: RuntimeAppCosignEnforcePort,
            useFactory: () => new RuntimeAppCosignEnforcePort.live(),
        },
        {
            provide: RuntimeAppEgressDefaultDenyPort,
            useFactory: () => new RuntimeAppEgressDefaultDenyPort.live(),
        },
        {
            provide: RuntimeAppProcessApprovalPort,
            useFactory: (
                services: ServiceClientShape,
                secrets: PlatformSecretShape
            ) => new RuntimeAppProcessApprovalPort.live(services, secrets),
            inject: [ServiceClient, PlatformSecret],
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
        ...RUNTIME_APP_VOLUME_BACKUPS_PROVIDERS,
        ...RUNTIME_APP_PLATFORM_SECRET_BINDINGS_PROVIDERS,
        ...RUNTIME_APP_DATABASE_CREDENTIALS_PROVIDERS,
        ...RUNTIME_APP_NATIVE_VOLUME_SNAPSHOTS_PROVIDERS,
        ...RUNTIME_APP_STORAGE_STAT_PROVIDERS,
        ...RUNTIME_APP_STEP_UP_VERIFIER_PROVIDERS,
        ...RUNTIME_APP_NETWORK_PROVIDERS,
        ...RUNTIME_APP_WEBHOOK_PROVIDERS,
        ...RUNTIME_APP_CDN_PROVIDERS,
        ...RUNTIME_APP_SIDECARS_PROVIDERS,
        ...RUNTIME_APP_GATEWAY_PROVIDERS,
        ...RUNTIME_APP_H05_METRICS_PROVIDERS,
        ...RUNTIME_APP_H05_COLLECTORS_PROVIDERS,
        ...RUNTIME_APP_H05_ACCESS_LOG_PROVIDERS,
        ...RUNTIME_APP_H05_LOG_DRAIN_PROVIDERS,
    ],
    exports: [RuntimeAppService],
}) {}
