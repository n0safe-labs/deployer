import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'

import { RuntimeAppSecretsController } from './runtime-app.secrets.controller'
import { RuntimeAppSecretsRepository } from './runtime-app.secrets.repository'
import { RuntimeAppSecretsService } from './runtime-app.secrets.service'

export const RUNTIME_APP_SECRETS_CONTROLLERS = [RuntimeAppSecretsController]

export const RUNTIME_APP_SECRETS_PROVIDERS = [
    {
        provide: RuntimeAppSecretsRepository,
        useFactory: (database: GlobalDatabaseServiceShape) =>
            new RuntimeAppSecretsRepository.live(database),
        inject: [GlobalDatabaseService],
    },
    {
        provide: RuntimeAppSecretsService,
        useClass: RuntimeAppSecretsService.live,
    },
]
