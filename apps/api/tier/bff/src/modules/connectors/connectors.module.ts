import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { BunSqlConnectorDriverLive } from './connectors.driver'
import { ConnectorDriverPort, ConnectorRepository } from './connectors.port'
import { ConnectorRepositoryImpl } from './connectors.repository'
import { ConnectorsController } from './controllers/connectors.controller'
import { ConnectorsService } from './services/connectors.service'

/**
 * External database connectors and the read-only query console (H08 feature 2).
 *
 * The module owns the `database_connectors` / `database_connector_queries`
 * tables through `ConnectorRepositoryImpl` over the global `DatabasePort`, and
 * binds `ConnectorDriverPort` to the live Bun.SQL adapter. Credentials are
 * sealed by the schema codec on write, decrypted only for the driver call, and
 * never returned or written into history/errors.
 */
export class ConnectorsModule extends createModuleContext(
    {
        controllers: [ConnectorsController],
        providers: [
            {
                provide: ConnectorRepository,
                useClass: ConnectorRepositoryImpl,
            },
            {
                provide: ConnectorDriverPort,
                useClass: BunSqlConnectorDriverLive,
            },
            {
                provide: ConnectorsService,
                useClass: ConnectorsService.live,
            },
        ],
        exports: [ConnectorsService],
    },
    DatabasePort
) {}
