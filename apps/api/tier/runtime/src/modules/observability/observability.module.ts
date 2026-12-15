import { createModuleContext, serviceLifecycle } from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import { ProjectCoreModule } from '@deployer/shared/core/modules/project/project-core.module'

import { DeploymentDomainModule } from '../deployment/deployment.module'
import { LogDrainDispatcher } from '../deployment/log-drains/log-drain/log-drain.dispatcher'
import { DeploymentRepositoryPort } from '../deployment/ports/deployment.ports'
import { DeploymentRepository } from '../deployment/repositories/deployment.repository'

import { ObservabilityController } from './controllers/observability.controller'
import { RuntimeLogsRepositoryPort } from './logs.ports'
import { RuntimeLogsRepository } from './repositories/runtime-logs.repository'
import {
    RuntimeLogDrainSink,
    type RuntimeLogDrainSinkShape,
} from './runtime-log-drain.sink'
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
        ProjectCoreModule,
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
            useFactory: (database: GlobalDatabaseServiceShape) =>
                new RuntimeLogsRepository(database),
            inject: [GlobalDatabaseService],
        },
        {
            provide: RuntimeLogsRepositoryPort,
            useExisting: RuntimeLogsRepository,
        },
        {
            provide: RuntimeLogDrainSink,
            useFactory: (
                dispatcher: LogDrainDispatcher
            ): RuntimeLogDrainSinkShape => ({
                record: (records) => {
                    for (const record of records) dispatcher.record(record)
                },
            }),
            inject: [LogDrainDispatcher],
        },
        {
            provide: RuntimeLogsCollector,
            useClass: RuntimeLogsCollector.live,
        },
        {
            provide: RuntimeLogRetention,
            useClass: RuntimeLogRetention.live,
        },
        serviceLifecycle(RuntimeLogsCollector),
        {
            provide: RuntimeLogsReadService,
            useClass: RuntimeLogsReadService.live,
        },
    ],
}) {}
