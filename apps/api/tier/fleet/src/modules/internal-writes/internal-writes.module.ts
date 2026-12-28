import { createModuleContext } from '@deployer/nest-effect'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { PeerReads } from '@deployer/shared/core/modules/peer-reads/index'
import { TraefikCoreModule } from '@deployer/shared/core/modules/traefik/traefik.module'
import {
    ServiceClients,
    type ServiceClientRegistry,
} from '@deployer/shared/server'

import { FleetDb } from '@/core/database/fleet-db'

import { InternalWritesInternalController } from './controllers/internal-writes-internal.controller'
import { InternalWritesRepository } from './repositories/internal-writes.repository'
import { IngressInternalWritesService } from './services/ingress-internal-writes.service'

/**
 * Peer-only writes over fleet-owned tables and ingress config.
 *
 * Intake of deployment rules, preview lifecycle mutations, registry credentials
 * and Traefik route sync from peer tiers, all through the signed system-actor
 * contract scoped to audience `fleet`.
 */
export class InternalWritesModule extends createModuleContext(
    {
        imports: [DatabaseModule, TraefikCoreModule],
        controllers: [InternalWritesInternalController],
        providers: [
            { provide: FleetDb, useExisting: DatabasePort },
            {
                provide: InternalWritesRepository,
                useClass: InternalWritesRepository.live,
            },
            {
                provide: IngressInternalWritesService,
                useFactory: (
                    services: ServiceClientRegistry,
                    secrets: PlatformSecretShape
                ) =>
                    new IngressInternalWritesService.live(
                        new PeerReads(services, secrets, 'svc-fleet')
                    ),
                inject: [ServiceClients, PlatformSecret],
            },
        ],
    },
    DatabasePort,
    FleetDb
) {}
