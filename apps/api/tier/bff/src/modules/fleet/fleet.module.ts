import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { FleetController } from './controllers/fleet.controller'
import { FleetClientsPort, ScanClientsPort } from './fleet.clients.port'
import { FleetOpsRepository } from './repositories/fleet-ops.repository'
import { FleetService } from './services/fleet.service'

/**
 * Fleet — the dashboard's Fleet section.
 *
 * Declares the readers it consumes, like every module in this tier. The clients are not declared:
 * they come from the `@Global()` `ServiceClientModule`, and `FleetClientsPort` is bound to the ONE
 * registry with `useExisting`. The ops repository reads the global Postgres tables directly via
 * `DatabasePort` (the `@Global()` database module), like the feature-flag repository.
 */
export class FleetModule extends createModuleContext(
    {
        controllers: [FleetController],
        providers: [
            {
                provide: FleetClientsPort,
                useExisting: ServiceClientRegistry,
            },
            {
                provide: ScanClientsPort,
                useFactory: () =>
                    new ServiceClientRegistry({
                        timeoutMs: 300_000,
                    }),
            },
            {
                provide: FleetOpsRepository,
                useClass: FleetOpsRepository.live,
            },
            { provide: FleetService, useClass: FleetService.live },
        ],
    },
    DatabasePort,
    FleetOpsRepository
) {}
