import { createModuleContext, serviceLifecycle } from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import {
    DatabasePort,
    PlatformDatabasePort,
    type DatabaseShape,
} from '@deployer/shared/core/modules/database/storage'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import {
    PlatformControlStore,
    type PlatformControlStoreShape,
} from '@deployer/shared/core/modules/platform-control/platform-control.store'
import { RuntimeProjectAccessModule } from '../../core/project-access/runtime-project-access.module'
import { isWorkerProcess } from '@deployer/shared/server'

import { DeploymentDomainModule } from '../deployment/deployment.module'
import { DeploymentRepositoryPort } from '../deployment/ports/deployment.ports'
import { DeploymentRepository } from '../deployment/repositories/deployment.repository'

import { ObservabilityController } from './controllers/observability.controller'
import { RuntimeLogsRepositoryPort } from './logs.ports'
import { RuntimeLogsRepository } from './repositories/runtime-logs.repository'
import { ObservabilityScrapeService } from './services/observability-scrape.service'
import { RuntimeLogRetention } from './services/runtime-log-retention.service'
import { RuntimeLogsCollector } from './services/runtime-logs-collector.service'
import { RuntimeLogsReadService } from './services/runtime-logs-read.service'

/**
 * The per-service scrape descriptor a Prometheus/VM job reads.
 *
 * It reads through the deployment module's saved-service seed (the same read the deploy
 * path uses) and binds the repository as a port, so the scrape answer cannot drift from
 * the configuration a deployment would run.
 */
export class ObservabilityModule extends createModuleContext({
    imports: [
        DatabaseModule,
        CoreDockerModule,
        RuntimeProjectAccessModule,
        DeploymentDomainModule,
    ],
    controllers: [ObservabilityController],
    providers: [
        {
            provide: DeploymentRepositoryPort,
            useExisting: DeploymentRepository,
        },
        {
            provide: ObservabilityScrapeService,
            useClass: ObservabilityScrapeService.live,
        },
        {
            provide: RuntimeLogsRepository,
            useFactory: (
                database: DatabaseShape,
                platformDatabase: DatabaseShape,
                platform?: PlatformControlStoreShape
            ) => new RuntimeLogsRepository(database, platform, platformDatabase),
            inject: [
                DatabasePort,
                PlatformDatabasePort,
                { token: PlatformControlStore, optional: true },
            ],
        },
        {
            provide: RuntimeLogsRepositoryPort,
            useExisting: RuntimeLogsRepository,
        },
        {
            provide: RuntimeLogsCollector,
            useClass: RuntimeLogsCollector.live,
        },
        {
            provide: RuntimeLogRetention,
            useClass: RuntimeLogRetention.live,
        },
        // Runtime log collection lifecycle runs only in the standalone runtime worker.
        ...(isWorkerProcess('execution')
            ? [serviceLifecycle(RuntimeLogsCollector)]
            : []),
        {
            provide: RuntimeLogsReadService,
            useClass: RuntimeLogsReadService.live,
        },
    ],
}) {}
