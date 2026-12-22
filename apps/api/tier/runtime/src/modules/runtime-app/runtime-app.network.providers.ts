import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'

import { RuntimeAppNetworkController } from './runtime-app.network.controller'
import {
    HostnameDnsResolver,
    RuntimeAppHostnameRoutePort,
} from './runtime-app.network.hostname-port'
import { RuntimeAppNetworkRepository } from './runtime-app.network.repository'
import { RuntimeAppNetworkService } from './runtime-app.network.service'

export const RUNTIME_APP_NETWORK_CONTROLLERS = [RuntimeAppNetworkController]

export const RUNTIME_APP_NETWORK_PROVIDERS = [
    {
        provide: RuntimeAppNetworkRepository,
        useFactory: (database: GlobalDatabaseServiceShape) =>
            new RuntimeAppNetworkRepository.live(database),
        inject: [GlobalDatabaseService],
    },
    {
        provide: HostnameDnsResolver,
        useClass: HostnameDnsResolver.live,
    },
    {
        provide: RuntimeAppHostnameRoutePort,
        useClass: RuntimeAppHostnameRoutePort.live,
    },
    {
        provide: RuntimeAppNetworkService,
        useClass: RuntimeAppNetworkService.live,
    },
]
