import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'

import { RuntimeAppSecretsController } from './runtime-app.secrets.controller'
import { RuntimeAppSecretsRepository } from './runtime-app.secrets.repository'
import { RuntimeAppSecretsService } from './runtime-app.secrets.service'
import { RuntimeSecretWriteController } from './runtime-app.secret-write.controller'
import { RuntimeSecretWriteRepository } from './runtime-app.secret-write.repository'
import { RuntimeSecretWriteService } from './runtime-app.secret-write.service'

export const RUNTIME_APP_SECRETS_CONTROLLERS = [
    RuntimeAppSecretsController,
    RuntimeSecretWriteController,
]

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
    {
        provide: RuntimeSecretWriteRepository,
        useFactory: (database: GlobalDatabaseServiceShape) =>
            new RuntimeSecretWriteRepository.live(database),
        inject: [GlobalDatabaseService],
    },
    {
        provide: RuntimeSecretWriteService,
        useClass: RuntimeSecretWriteService.live,
    },
]
