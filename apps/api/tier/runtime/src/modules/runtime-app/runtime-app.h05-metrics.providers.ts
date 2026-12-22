import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'

import { RuntimeAppH05MetricsController } from './runtime-app.h05-metrics.controller'
import { RuntimeH05MetricsRepository } from './runtime-app.h05-metrics.repository'
import {
    RuntimeAppScrapeProviderPort,
    RuntimeH05MetricsService,
} from './runtime-app.h05-metrics.service'

export const RUNTIME_APP_H05_METRICS_CONTROLLERS = [
    RuntimeAppH05MetricsController,
]

export const RUNTIME_APP_H05_METRICS_PROVIDERS = [
    {
        provide: RuntimeH05MetricsRepository,
        useFactory: (database: GlobalDatabaseServiceShape) =>
            new RuntimeH05MetricsRepository.live(database),
        inject: [GlobalDatabaseService],
    },
    {
        provide: RuntimeAppScrapeProviderPort,
        useClass: RuntimeAppScrapeProviderPort.live,
    },
    {
        provide: RuntimeH05MetricsService,
        useClass: RuntimeH05MetricsService.live,
    },
]
