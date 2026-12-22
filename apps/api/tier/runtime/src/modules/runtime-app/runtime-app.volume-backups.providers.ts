import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'

import { RuntimeAppVolumeBackupsController } from './runtime-app.volume-backups.controller'
import {
    RuntimeVolumeBackupStateLive,
    RuntimeVolumeBackupStatePort,
    RuntimeVolumeBackupStoreLive,
    RuntimeVolumeBackupStorePort,
} from './runtime-app.volume-backups.ports'
import { RuntimeAppVolumeBackupsRepository } from './runtime-app.volume-backups.repository'
import { RuntimeAppVolumeBackupsService } from './runtime-app.volume-backups.service'

export const RUNTIME_APP_VOLUME_BACKUPS_CONTROLLERS = [
    RuntimeAppVolumeBackupsController,
]

export const RUNTIME_APP_VOLUME_BACKUPS_PROVIDERS = [
    {
        provide: RuntimeAppVolumeBackupsRepository,
        useFactory: (database: GlobalDatabaseServiceShape) =>
            new RuntimeAppVolumeBackupsRepository.live(database),
        inject: [GlobalDatabaseService],
    },
    {
        provide: RuntimeVolumeBackupStorePort,
        useFactory: () => new RuntimeVolumeBackupStoreLive(),
    },
    {
        provide: RuntimeVolumeBackupStatePort,
        useFactory: (database: GlobalDatabaseServiceShape) =>
            new RuntimeVolumeBackupStateLive(database),
        inject: [GlobalDatabaseService],
    },
    {
        provide: RuntimeAppVolumeBackupsService,
        useClass: RuntimeAppVolumeBackupsService.live,
    },
]
