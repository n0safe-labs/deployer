import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'

import { CdnPurgeProviderPort } from '../cdn/cdn.provider'

import { RuntimeAppCdnPurgeController } from './runtime-app.cdn.controller'
import { RuntimeAppCdnRepository } from './runtime-app.cdn.repository'
import { RuntimeAppCdnPurgeService } from './runtime-app.cdn.service'

export const RUNTIME_APP_CDN_CONTROLLERS = [RuntimeAppCdnPurgeController]

export const RUNTIME_APP_CDN_PROVIDERS = [
    {
        provide: RuntimeAppCdnRepository,
        useFactory: (database: GlobalDatabaseServiceShape) =>
            new RuntimeAppCdnRepository.live(database),
        inject: [GlobalDatabaseService],
    },
    {
        provide: CdnPurgeProviderPort,
        useClass: CdnPurgeProviderPort.live,
    },
    {
        provide: RuntimeAppCdnPurgeService,
        useClass: RuntimeAppCdnPurgeService.live,
    },
]
