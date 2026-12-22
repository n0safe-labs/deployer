import { RuntimeAppStorageStatController } from './runtime-app.storage-stat.controller'
import { VolumeFreeSpaceStatPort } from './runtime-app.storage-stat.port'
import { RuntimeAppStorageStatService } from './runtime-app.storage-stat.service'

export const RUNTIME_APP_STORAGE_STAT_CONTROLLERS = [
    RuntimeAppStorageStatController,
]

export const RUNTIME_APP_STORAGE_STAT_PROVIDERS = [
    {
        provide: VolumeFreeSpaceStatPort,
        useClass: VolumeFreeSpaceStatPort.live,
    },
    {
        provide: RuntimeAppStorageStatService,
        useClass: RuntimeAppStorageStatService.live,
    },
]
