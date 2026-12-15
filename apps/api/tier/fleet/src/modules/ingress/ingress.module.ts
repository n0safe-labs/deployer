import { createModuleContext } from '@deployer/nest-effect'
import { GlobalDatabaseModule } from '@deployer/shared/core/modules/database/global/global-database.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { FleetDb } from '@/core/database/fleet-db'

import { IngressController } from './controllers/ingress.controller'
import { IngressStore } from './repositories/ingress.repository'
import { IngressService } from './services/ingress.service'

/**
 * Ingress middleware configuration: the kind catalogue, typed definitions, scoped values and the
 * preview that runs the compiler's own resolution.
 *
 * It owns no route or lane document — publishing stays with the reachability/edge surface — so the
 * module can be mounted without changing what any lane serves.
 */
export class IngressModule extends createModuleContext(
    {
        imports: [GlobalDatabaseModule],
        controllers: [IngressController],
        providers: [
            { provide: FleetDb, useValue: FleetDb.live },
            { provide: IngressStore, useClass: IngressStore.live },
            { provide: IngressService, useClass: IngressService.live },
        ],
    },
    DatabasePort
) {}
