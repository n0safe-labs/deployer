import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { PlatformMetricsInternalController } from './controllers/platform-metrics-internal.controller'
import { MetricStoreRepository } from './repositories/metric-store.repository'

/** Identity owns platform metric samples, rollups, ingest state and dashboards. */
export class PlatformMetricsDomainModule extends createModuleContext(
    {
        controllers: [PlatformMetricsInternalController],
        providers: [
            {
                provide: MetricStoreRepository,
                useClass: MetricStoreRepository.live,
            },
        ],
    },
    DatabasePort
) {}
