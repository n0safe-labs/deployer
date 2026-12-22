import { serviceLifecycle } from '@deployer/nest-effect'
import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'

import { RuntimeAppH04GcService } from './runtime-app.h04gc.service'
import { RuntimeAppH04GcWorker } from './runtime-app.h04gc.worker'
import { RuntimeAppPortsController } from './runtime-app.ports.controller'
import { RuntimeAppPortExposurePort } from './runtime-app.ports.exposure'
import { RuntimeAppPortsRepository } from './runtime-app.ports.repository'
import { RuntimeAppPortsService } from './runtime-app.ports.service'
import { RuntimeAppSidecarsController } from './runtime-app.sidecars.controller'
import { RuntimeAppSidecarEnvResolver } from './runtime-app.sidecars.env'
import { RuntimeAppSidecarsRepository } from './runtime-app.sidecars.repository'
import { RuntimeAppSidecarsService } from './runtime-app.sidecars.service'

export { RuntimeAppH04GcWorker } from './runtime-app.h04gc.worker'
export { RuntimeAppH04GcService } from './runtime-app.h04gc.service'

export const RUNTIME_APP_SIDECARS_CONTROLLERS = [RuntimeAppSidecarsController]

export const RUNTIME_APP_PORTS_CONTROLLERS = [RuntimeAppPortsController]

const databaseInject = [GlobalDatabaseService]

export const RUNTIME_APP_SIDECARS_PROVIDERS = [
    {
        provide: RuntimeAppSidecarsRepository,
        useFactory: (database: GlobalDatabaseServiceShape) =>
            new RuntimeAppSidecarsRepository.live(database),
        inject: databaseInject,
    },
    {
        provide: RuntimeAppSidecarEnvResolver,
        useClass: RuntimeAppSidecarEnvResolver.live,
    },
    {
        provide: RuntimeAppSidecarsService,
        useClass: RuntimeAppSidecarsService.live,
    },
    {
        provide: RuntimeAppPortsRepository,
        useFactory: (database: GlobalDatabaseServiceShape) =>
            new RuntimeAppPortsRepository.live(database),
        inject: databaseInject,
    },
    {
        provide: RuntimeAppPortExposurePort,
        useClass: RuntimeAppPortExposurePort.live,
    },
    {
        provide: RuntimeAppPortsService,
        useClass: RuntimeAppPortsService.live,
    },
    {
        provide: RuntimeAppH04GcService,
        useClass: RuntimeAppH04GcService.live,
    },
    {
        provide: RuntimeAppH04GcWorker,
        useClass: RuntimeAppH04GcWorker.live,
    },
    serviceLifecycle(RuntimeAppH04GcWorker),
] as const
