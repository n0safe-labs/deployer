import { serviceLifecycle } from '@deployer/nest-effect'
import { createModuleContext } from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'

import { TraceStoreController } from './trace-store.controller'
import { TraceStoreRepository } from './trace-store.ports'
import { TraceStoreDrizzleRepository } from './trace-store.repository'
import { TraceRetentionWorker } from './trace-store.retention.worker'
import { TraceStoreService } from './trace-store.service'

/**
 * Native OTLP/HTTP trace ingestion and persisted trace store (H08 feature 1).
 *
 * Imports `DatabaseModule` (global Postgres pool + NodeState exports including
 * `PlatformSecret`). The repository is bound from `GlobalDatabaseService`, the
 * same runtime database shape RuntimeLogsRepository uses. Route:
 * `POST /observability/otlp/v1/traces` (raw controller, not an oRPC procedure).
 */
export class TraceStoreModule extends createModuleContext({
    imports: [DatabaseModule],
    controllers: [TraceStoreController],
    providers: [
        {
            provide: TraceStoreRepository,
            useFactory: (database: GlobalDatabaseServiceShape) =>
                new TraceStoreDrizzleRepository(database),
            inject: [GlobalDatabaseService],
        },
        {
            provide: TraceStoreService,
            useFactory: () => new TraceStoreService.live(),
        },
        {
            provide: TraceRetentionWorker,
            useClass: TraceRetentionWorker.live,
        },
        serviceLifecycle(TraceRetentionWorker),
    ],
    exports: [TraceStoreRepository, TraceStoreService],
}) {}
