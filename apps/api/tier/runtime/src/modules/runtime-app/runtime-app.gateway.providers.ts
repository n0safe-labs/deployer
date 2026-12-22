import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'
import { AppInstanceService } from '@deployer/shared/core/modules/platform-ingress/services/app-instance.service'

import { RuntimeAppGatewayController } from './runtime-app.gateway.controller'

export const RUNTIME_APP_GATEWAY_CONTROLLERS = [RuntimeAppGatewayController]

export const RUNTIME_APP_GATEWAY_PROVIDERS = [
    {
        provide: AppInstanceService,
        useFactory: (database: GlobalDatabaseServiceShape) =>
            new AppInstanceService.live(database as never),
        inject: [GlobalDatabaseService],
    },
]
