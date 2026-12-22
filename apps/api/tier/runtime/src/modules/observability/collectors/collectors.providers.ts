import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'

import { MetricHistoryWorker } from '../metric-history.worker'
import { MetricHistoryRepository } from '../metrics-history/metric-history.repository'
import { MetricHistoryService } from '../metrics-history/metric-history.service'

import {
    KubernetesCollectorAdapter,
    NomadCollectorAdapter,
} from './collectors.adapters'
import { CollectorRepository } from './collectors.repository'
import { RuntimeCollectorsService } from './collectors.service'
import { RuntimeMetricCollectorsWorker } from './collectors.worker'

/**
 * Provider arrays for the observability module (owned by integration):
 * spread `RUNTIME_COLLECTORS_PROVIDERS` into `providers`, register
 * `serviceLifecycle(RuntimeMetricCollectorsWorker)` and
 * `serviceLifecycle(MetricHistoryWorker)` (or use the lifecycle arrays), and
 * ensure `KubernetesClusterRegistry`, `KubernetesClusterRepository`,
 * `RunnerEnvPort` and `RuntimeDb` are resolvable in the module context for the
 * live Kubernetes adapter.
 */
export const RUNTIME_COLLECTORS_PROVIDERS = [
    {
        provide: CollectorRepository,
        useFactory: (database: GlobalDatabaseServiceShape) =>
            new CollectorRepository.live(database),
        inject: [GlobalDatabaseService],
    },
    {
        provide: KubernetesCollectorAdapter,
        useFactory: () => new KubernetesCollectorAdapter.live(),
    },
    {
        provide: NomadCollectorAdapter,
        useFactory: () => new NomadCollectorAdapter.live({ env: process.env }),
    },
    {
        provide: RuntimeCollectorsService,
        useClass: RuntimeCollectorsService.live,
    },
    {
        provide: RuntimeMetricCollectorsWorker,
        useClass: RuntimeMetricCollectorsWorker.live,
    },
]

export const RUNTIME_COLLECTORS_LIFECYCLE = [RuntimeMetricCollectorsWorker]

export const RUNTIME_METRIC_HISTORY_PROVIDERS = [
    {
        provide: MetricHistoryRepository,
        useFactory: (database: GlobalDatabaseServiceShape) =>
            new MetricHistoryRepository(database),
        inject: [GlobalDatabaseService],
    },
    {
        provide: MetricHistoryService,
        useFactory: (database: GlobalDatabaseServiceShape) =>
            new MetricHistoryService.live(
                new MetricHistoryRepository(database),
                { env: process.env }
            ),
        inject: [GlobalDatabaseService],
    },
    {
        provide: MetricHistoryWorker,
        useClass: MetricHistoryWorker.live,
    },
]

export const RUNTIME_METRIC_HISTORY_LIFECYCLE = [MetricHistoryWorker]
