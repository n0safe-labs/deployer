import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'

import { RuntimeAppPlatformSecretBindingsController } from './runtime-app.platform-secret-bindings.controller'
import { RuntimeAppPlatformSecretBindingsRepository } from './runtime-app.platform-secret-bindings.repository'
import { RuntimeAppPlatformSecretBindingsService } from './runtime-app.platform-secret-bindings.service'
import { RuntimeAppStepUpService } from './runtime-app.step-up.service'

export const RUNTIME_APP_PLATFORM_SECRET_BINDINGS_CONTROLLERS = [
    RuntimeAppPlatformSecretBindingsController,
]

export const RUNTIME_APP_PLATFORM_SECRET_BINDINGS_PROVIDERS = [
    {
        provide: RuntimeAppPlatformSecretBindingsRepository,
        useFactory: (database: GlobalDatabaseServiceShape) =>
            new RuntimeAppPlatformSecretBindingsRepository.live(database),
        inject: [GlobalDatabaseService],
    },
    {
        provide: RuntimeAppStepUpService,
        useClass: RuntimeAppStepUpService.live,
    },
    {
        provide: RuntimeAppPlatformSecretBindingsService,
        useClass: RuntimeAppPlatformSecretBindingsService.live,
    },
]
