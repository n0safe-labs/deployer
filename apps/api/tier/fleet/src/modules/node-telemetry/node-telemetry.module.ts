import { createModuleContext } from '@deployer/nest-effect'
import { GlobalDatabaseModule } from '@deployer/shared/core/modules/database/global/global-database.module'
import { GlobalDatabaseService } from '@deployer/shared/core/modules/database/services/global-database.service'

import { FleetDatabasePort } from '@/modules/fleet/repositories/fleet.repository'

import { NodeTelemetryController } from './node-telemetry.controller'
import {
    NodeTelemetryRepository,
    NodeTelemetryService,
} from './node-telemetry.ports'
import { NodeTelemetryRepositoryImpl } from './node-telemetry.repository'
import { NodeTelemetryServiceImpl } from './node-telemetry.service'

/**
 * Remote-node hardware/telemetry inventory (H09 F2).
 *
 * Owns its own controller, Drizzle repository, service and ingest audit ledger
 * over the shared global database. Register once in `FleetServiceModule`
 * (snippet in the H09 integration report); no existing fleet module is edited.
 */
export class NodeTelemetryModule extends createModuleContext({
    imports: [GlobalDatabaseModule],
    controllers: [NodeTelemetryController],
    providers: [
        { provide: FleetDatabasePort, useExisting: GlobalDatabaseService },
        {
            provide: NodeTelemetryRepository,
            useClass: NodeTelemetryRepositoryImpl,
        },
        {
            provide: NodeTelemetryService,
            useFactory: (repository: NodeTelemetryRepositoryImpl) =>
                new NodeTelemetryServiceImpl(repository),
            inject: [NodeTelemetryRepository],
        },
    ],
    exports: [NodeTelemetryService],
}) {}
