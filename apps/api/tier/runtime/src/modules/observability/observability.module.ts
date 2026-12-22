import { createModuleContext, serviceLifecycle } from '@deployer/nest-effect'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import { ProjectCoreModule } from '@deployer/shared/core/modules/project/project-core.module'

import { RuntimeDb } from '../../core/database/runtime-db'
import { DockerContainersModule } from '../docker/domains/containers/docker-containers.module'
import {
    NODE_AGENT,
    type NodeAgent,
} from '../docker/domains/containers/mesh/docker-node-mesh'
import { DeploymentDomainModule } from '../deployment/deployment.module'
import { LogDrainDispatcher } from '../deployment/log-drains/log-drain/log-drain.dispatcher'
import { DeploymentRepositoryPort } from '../deployment/ports/deployment.ports'
import { DeploymentRepository } from '../deployment/repositories/deployment.repository'
import { KubernetesClusterRepository } from '../runners/kubernetes/registry/kubernetes-cluster.repository'
import { KubernetesClusterRegistry } from '../runners/kubernetes/registry/kubernetes-cluster-registry.service'
import { RunnerEnvPort } from '../runners/runners.ports'

import { ObservabilityController } from './controllers/observability.controller'
import { LogSearchController } from './log-search/log-search.controller'
import { LogSearchRepository } from './log-search/log-search.repository'
import { LogSearchService } from './log-search/log-search.service'
import { CollectorRepository } from './collectors/collectors.repository'
import {
    KubernetesCollectorAdapter,
    NomadCollectorAdapter,
} from './collectors/collectors.adapters'
import {
    RUNTIME_COLLECTORS_PROVIDERS,
    RUNTIME_METRIC_HISTORY_PROVIDERS,
} from './collectors/collectors.providers'
import { RuntimeCollectorsService } from './collectors/collectors.service'
import { MetricHistoryController } from './metrics-history/metric-history.controller'
import { MetricHistoryService } from './metrics-history/metric-history.service'
import { RuntimeLogsRepositoryPort } from './logs.ports'
import { RuntimeLogsRepository } from './repositories/runtime-logs.repository'
import {
    RuntimeLogDrainSink,
    type RuntimeLogDrainSinkShape,
} from './runtime-log-drain.sink'
import { ObservabilityScrapeService } from './services/observability-scrape.service'
import { MetricHistoryWorker } from './metric-history.worker'
import { RuntimeMetricCollectorsWorker } from './collectors/collectors.worker'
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
        EnvModule,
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
        { provide: RuntimeDb, useValue: RuntimeDb.live },
        { provide: RunnerEnvPort, useExisting: EnvService },
        {
            provide: KubernetesClusterRepository,
            useClass: KubernetesClusterRepository.live,
        },
        {
            provide: KubernetesClusterRegistry,
            useClass: KubernetesClusterRegistry.live,
        },
        ...RUNTIME_METRIC_HISTORY_PROVIDERS,
        ...RUNTIME_COLLECTORS_PROVIDERS,
        serviceLifecycle(MetricHistoryWorker),
        serviceLifecycle(RuntimeMetricCollectorsWorker),
        {
            provide: LogSearchService,
            useFactory: (database: GlobalDatabaseServiceShape) =>
                new LogSearchService.live(new LogSearchRepository(database)),
            inject: [GlobalDatabaseService],
        },
    ],
    exports: [
        MetricHistoryService,
        RuntimeCollectorsService,
        CollectorRepository,
        KubernetesCollectorAdapter,
        NomadCollectorAdapter,
        KubernetesClusterRegistry,
        KubernetesClusterRepository,
        RunnerEnvPort,
        RuntimeDb,
    ],
}) {}
