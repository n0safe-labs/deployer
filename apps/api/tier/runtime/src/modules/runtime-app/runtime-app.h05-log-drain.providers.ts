import { serviceLifecycle } from '@deployer/nest-effect'
import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'

import { LogDrainDispatcher } from '../deployment/log-drains/log-drain/log-drain.dispatcher'

import { RuntimeAppLogDrainRepository } from './runtime-app.h05-log-drain.repository'
import {
    RuntimeAppLogDrainPort,
    RuntimeAppLogDrainService,
    type RuntimeAppLogDrainPortShape,
} from './runtime-app.h05-log-drain.service'
import { RuntimeAppLogDrainWorker } from './runtime-app.h05-log-drain.worker'

const unavailablePort: RuntimeAppLogDrainPortShape = {
    available: false,
    enabledDestinationCount: () =>
        Promise.reject(new Error('log drain dispatcher is unavailable')),
    record: () => {
        throw new Error('log drain dispatcher is unavailable')
    },
    flushNow: () =>
        Promise.reject(new Error('log drain dispatcher is unavailable')),
}

const databaseInject = [GlobalDatabaseService]
const logDrainDispatcherInject = [{ token: LogDrainDispatcher, optional: true }]

export const RUNTIME_APP_H05_LOG_DRAIN_PROVIDERS = [
    {
        provide: RuntimeAppLogDrainRepository,
        useFactory: (database: GlobalDatabaseServiceShape) =>
            new RuntimeAppLogDrainRepository.live(database),
        inject: databaseInject,
    },
    {
        provide: RuntimeAppLogDrainPort,
        useFactory: (
            dispatcher?: LogDrainDispatcher
        ): RuntimeAppLogDrainPortShape =>
            dispatcher === undefined
                ? unavailablePort
                : {
                      available: true,
                      enabledDestinationCount: () =>
                          dispatcher.enabledDestinationCount(),
                      record: (record) => {
                          dispatcher.record(record)
                      },
                      flushNow: () => dispatcher.flushNow(),
                  },
        inject: logDrainDispatcherInject,
    },
    {
        provide: RuntimeAppLogDrainService,
        useClass: RuntimeAppLogDrainService.live,
    },
    {
        provide: RuntimeAppLogDrainWorker,
        useClass: RuntimeAppLogDrainWorker.live,
    },
    serviceLifecycle(RuntimeAppLogDrainWorker),
] as const
