import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'

import { RuntimeAppAccessLogController } from './runtime-app.access-log.controller'
import { RuntimeAppAccessLogRepository } from './runtime-app.access-log.repository'
import { RuntimeAppAccessLogService } from './runtime-app.access-log.service'

export const RUNTIME_APP_ACCESS_LOG_CONTROLLERS = [
    RuntimeAppAccessLogController,
]

export const RUNTIME_APP_ACCESS_LOG_PROVIDERS = [
    {
        provide: RuntimeAppAccessLogRepository,
        useFactory: (database: GlobalDatabaseServiceShape) =>
            new RuntimeAppAccessLogRepository.live(database),
        inject: [GlobalDatabaseService],
    },
    {
        provide: RuntimeAppAccessLogService,
        useClass: RuntimeAppAccessLogService.live,
    },
]
