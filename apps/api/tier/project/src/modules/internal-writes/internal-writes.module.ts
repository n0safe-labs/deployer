import { createModuleContext, effectHostProvider } from '@deployer/nest-effect'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { PeerReads } from '@deployer/shared/core/modules/peer-reads/index'
import {
    ServiceClients,
    type ServiceClientRegistry,
} from '@deployer/shared/server'

import { InternalWritesInternalController } from './controllers/internal-writes-internal.controller'
import {
    InternalWritesRepository,
    InternalWritesRepositoryImpl,
} from './repositories/internal-writes.repository'

/**
 * Peer writes over project-owned aggregates: domain certificate inventory and
 * preview-to-stable mapping promotion (which asks fleet to re-sync routes and
 * deactivate previews).
 */
export class InternalWritesModule extends createModuleContext(
    {
        imports: [DatabaseModule],
        controllers: [InternalWritesInternalController],
        providers: [
            effectHostProvider(),
            {
                provide: InternalWritesRepository,
                useFactory: (
                    services: ServiceClientRegistry,
                    secrets: PlatformSecretShape
                ) =>
                    new InternalWritesRepositoryImpl(
                        new PeerReads(services, secrets, 'svc-project')
                    ),
                inject: [ServiceClients, PlatformSecret],
            },
        ],
        exports: [],
    },
    DatabasePort
) {}
