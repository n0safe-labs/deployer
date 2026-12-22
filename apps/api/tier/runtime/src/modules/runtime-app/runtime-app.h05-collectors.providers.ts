import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'

import { RuntimeAppH05CollectorsController } from './runtime-app.h05-collectors.controller'
import { RuntimeAppH05CollectorExecutionPort } from './runtime-app.h05-collectors.rules'
import { RuntimeAppH05CollectorsRepository } from './runtime-app.h05-collectors.repository'
import { RuntimeAppH05CollectorsService } from './runtime-app.h05-collectors.service'

export const RUNTIME_APP_H05_COLLECTORS_CONTROLLERS = [
    RuntimeAppH05CollectorsController,
]

/**
 * Provider array for `RuntimeAppRouteModule`. The execution port resolves
 * `MetricHistoryService` and `RuntimeCollectorsService` from the module
 * context, so integration spreads `RUNTIME_METRIC_HISTORY_PROVIDERS` and
 * `RUNTIME_COLLECTORS_PROVIDERS` (or exports those tokens from
 * `ObservabilityModule`) beside this array.
 */
export const RUNTIME_APP_H05_COLLECTORS_PROVIDERS = [
    {
        provide: RuntimeAppH05CollectorsRepository,
        useFactory: (database: GlobalDatabaseServiceShape) =>
            new RuntimeAppH05CollectorsRepository.live(database),
        inject: [GlobalDatabaseService],
    },
    {
        provide: RuntimeAppH05CollectorExecutionPort,
        useClass: RuntimeAppH05CollectorExecutionPort.live,
    },
    {
        provide: RuntimeAppH05CollectorsService,
        useClass: RuntimeAppH05CollectorsService.live,
    },
]
