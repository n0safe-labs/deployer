import { createModuleContext } from '@deployer/nest-effect'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { GlobalDatabaseModule } from '@deployer/shared/core/modules/database/global/global-database.module'
import { PeerReads } from '@deployer/shared/core/modules/peer-reads/index'
import {
    ServiceClients,
    type ServiceClientRegistry,
} from '@deployer/shared/server'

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
            { provide: FleetDb, useExisting: DatabasePort },
            {
                provide: IngressStore,
                useFactory: (
                    services: ServiceClientRegistry,
                    secrets: PlatformSecretShape
                ) =>
                    new IngressStore.live(
                        new PeerReads(services, secrets, 'svc-fleet')
                    ),
                inject: [ServiceClients, PlatformSecret],
            },
            { provide: IngressService, useClass: IngressService.live },
        ],
    },
    DatabasePort
) {}
