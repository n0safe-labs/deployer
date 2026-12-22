import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import { serviceLifecycle } from '@deployer/nest-effect'
import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'

import { LogDrainDispatcher } from '../deployment/log-drains/log-drain/log-drain.dispatcher'

import {
    RuntimeAccessLogAdapters,
    createAccessLogAdapters,
    liveDockerAccessLogPort,
    liveKubernetesAccessLogRuntime,
    liveNomadAccessLogRuntime,
    type DockerAccessLogPort,
} from './runtime-app.h05-access-log.adapters'
import { RuntimeAppH05AccessLogSourcesController } from './runtime-app.h05-access-log.controller'
import { RuntimeAccessLogRepository } from './runtime-app.h05-access-log.repository'
import {
    RuntimeAccessLogDrainPort,
    RuntimeAccessLogService,
    type RuntimeAccessLogDrainPortShape,
} from './runtime-app.h05-access-log.service'
import { RuntimeAccessLogCollectorWorker } from './runtime-app.h05-access-log.worker'

const unavailableDocker: DockerAccessLogPort = {
    listContainers: () =>
        Promise.reject(new Error('Docker engine is unavailable')),
    readContainerLogs: () =>
        Promise.reject(new Error('Docker engine is unavailable')),
}

const unavailableDrain: RuntimeAccessLogDrainPortShape = {
    available: false,
    record: () => {
        throw new Error('log drain dispatcher is unavailable')
    },
}

export const RUNTIME_APP_H05_ACCESS_LOG_CONTROLLERS = [
    RuntimeAppH05AccessLogSourcesController,
]

const dockerEngineInject = [{ token: DockerEngine, optional: true }]
const databaseInject = [GlobalDatabaseService]
const logDrainDispatcherInject = [{ token: LogDrainDispatcher, optional: true }]

export const RUNTIME_APP_H05_ACCESS_LOG_PROVIDERS = [
    {
        provide: RuntimeAccessLogAdapters,
        useFactory: (docker?: DockerEngineShape) =>
            createAccessLogAdapters({
                docker:
                    docker === undefined
                        ? unavailableDocker
                        : liveDockerAccessLogPort(docker),
                kubernetes: liveKubernetesAccessLogRuntime(),
                nomad: liveNomadAccessLogRuntime(),
            }),
        inject: dockerEngineInject,
    },
    {
        provide: RuntimeAccessLogRepository,
        useFactory: (database: GlobalDatabaseServiceShape) =>
            new RuntimeAccessLogRepository.live(database),
        inject: databaseInject,
    },
    {
        provide: RuntimeAccessLogDrainPort,
        useFactory: (
            dispatcher?: LogDrainDispatcher
        ): RuntimeAccessLogDrainPortShape =>
            dispatcher === undefined
                ? unavailableDrain
                : {
                      available: true,
                      record: (records) => {
                          for (const record of records)
                              dispatcher.record(record)
                      },
                  },
        inject: logDrainDispatcherInject,
    },
    {
        provide: RuntimeAccessLogService,
        useClass: RuntimeAccessLogService.live,
    },
    {
        provide: RuntimeAccessLogCollectorWorker,
        useClass: RuntimeAccessLogCollectorWorker.live,
    },
    serviceLifecycle(RuntimeAccessLogCollectorWorker),
] as const
