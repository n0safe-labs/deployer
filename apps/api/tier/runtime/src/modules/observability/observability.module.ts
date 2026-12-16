import { createModuleContext, serviceLifecycle } from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import { ProjectCoreModule } from '@deployer/shared/core/modules/project/project-core.module'

import { DockerContainersModule } from '../docker/domains/containers/docker-containers.module'
import {
    NODE_AGENT,
    type NodeAgent,
} from '../docker/domains/containers/mesh/docker-node-mesh'
import { DeploymentDomainModule } from '../deployment/deployment.module'
import { LogDrainDispatcher } from '../deployment/log-drains/log-drain/log-drain.dispatcher'
import { DeploymentRepositoryPort } from '../deployment/ports/deployment.ports'
import { DeploymentRepository } from '../deployment/repositories/deployment.repository'

import { ObservabilityController } from './controllers/observability.controller'
import { LogSearchController } from './log-search/log-search.controller'
import { LogSearchRepository } from './log-search/log-search.repository'
import { LogSearchService } from './log-search/log-search.service'
import { MetricHistoryController } from './metrics-history/metric-history.controller'
import { MetricHistoryRepository } from './metrics-history/metric-history.repository'
import { MetricHistoryService } from './metrics-history/metric-history.service'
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
        DockerContainersModule,
        ProjectCoreModule,
        DeploymentDomainModule,
    ],
    controllers: [
        ObservabilityController,
        MetricHistoryController,
        LogSearchController,
    ],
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
            // The collector stamps each line with the real node id the runtime mesh
            // learned from this node's agent; before it is learned the column stays NULL.
            provide: RuntimeLogsCollector,
            useFactory: (holder: NodeAgent) =>
                new RuntimeLogsCollector.live({
                    nodeId: () => holder.selfNodeId ?? null,
                }),
            inject: [NODE_AGENT],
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
        {
            provide: MetricHistoryService,
            useFactory: (database: GlobalDatabaseServiceShape) =>
                new MetricHistoryService.live(
                    new MetricHistoryRepository(database)
                ),
            inject: [GlobalDatabaseService],
        },
        {
            provide: LogSearchService,
            useFactory: (database: GlobalDatabaseServiceShape) =>
                new LogSearchService.live(new LogSearchRepository(database)),
            inject: [GlobalDatabaseService],
        },
    ],
}) {}
