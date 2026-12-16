import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'

import { RuntimeAppPeerController } from './runtime-app.peer.controller'
import { RuntimeAppPeerRepository } from './runtime-app.peer.repository'
import { RuntimeAppPeerService } from './runtime-app.peer.service'

export const RUNTIME_APP_PEER_CONTROLLERS = [RuntimeAppPeerController]

export const RUNTIME_APP_PEER_PROVIDERS = [
    {
        provide: RuntimeAppPeerRepository,
        useFactory: (database: GlobalDatabaseServiceShape) =>
            new RuntimeAppPeerRepository.live(database),
        inject: [GlobalDatabaseService],
    },
    {
        provide: RuntimeAppPeerService,
        useClass: RuntimeAppPeerService.live,
    },
]
