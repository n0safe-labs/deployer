import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'

import { RuntimeAppDatabaseCredentialsController } from './runtime-app.database-credentials.controller'
import {
    RuntimeDatabaseCredentialRepository,
    RuntimeDatabaseCredentialRepositoryImpl,
    RuntimeDatabaseCredentialSourcePort,
    liveRuntimeDatabaseCredentialSource,
} from './runtime-app.database-credentials.repository'
import { RuntimeAppDatabaseCredentialsService } from './runtime-app.database-credentials.service'
import {
    RuntimeDatabaseConnectionDeliveryConfigPort,
    type RuntimeDatabaseConnectionDeliveryConfig,
} from './runtime-app.database-delivery.rules'

export const RUNTIME_APP_DATABASE_CREDENTIALS_CONTROLLERS = [
    RuntimeAppDatabaseCredentialsController,
]

export function liveDatabaseConnectionDeliveryConfig(
    env: Record<string, string | undefined> = process.env
): RuntimeDatabaseConnectionDeliveryConfig {
    const mount =
        env['DEPLOYER_DATABASE_CONNECTION_MOUNT_DIR']?.trim() ||
        env['DATABASE_CONNECTION_DELIVERY_MOUNT_DIR']?.trim() ||
        env['DATABASE_CREDENTIAL_MOUNT_DIR']?.trim() ||
        ''
    const target =
        env['DEPLOYER_DATABASE_CONNECTION_TARGET_DIR']?.trim() || null
    return {
        mountDir: mount === '' ? null : mount,
        targetDir: target,
    }
}

export const RUNTIME_APP_DATABASE_CREDENTIALS_PROVIDERS = [
    {
        provide: RuntimeDatabaseCredentialRepository,
        useFactory: (database: GlobalDatabaseServiceShape) =>
            new RuntimeDatabaseCredentialRepositoryImpl(database),
        inject: [GlobalDatabaseService],
    },
    {
        provide: RuntimeDatabaseCredentialSourcePort,
        useFactory: (database: GlobalDatabaseServiceShape) =>
            liveRuntimeDatabaseCredentialSource(database),
        inject: [GlobalDatabaseService],
    },
    {
        provide: RuntimeDatabaseConnectionDeliveryConfigPort,
        useFactory: () => liveDatabaseConnectionDeliveryConfig(),
    },
    {
        provide: RuntimeAppDatabaseCredentialsService,
        useClass: RuntimeAppDatabaseCredentialsService.live,
    },
]
