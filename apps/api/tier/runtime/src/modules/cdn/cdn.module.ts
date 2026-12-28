import { createModuleContext } from '@deployer/nest-effect'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { PeerReads } from '@deployer/shared/core/modules/peer-reads/index'
import { RuntimeProjectAccessModule } from '../../core/project-access/runtime-project-access.module'
import {
    ServiceClients,
    type ServiceClientRegistry,
} from '@deployer/shared/server'

import { CdnPurgeProviderPort } from './cdn.provider'
import { CdnController } from './controllers/cdn.controller'
import { CdnRepository } from './repositories/cdn.repository'
import { CdnService } from './services/cdn.service'

/**
 * CDN configuration and purges for hosts the one ingress already publishes.
 *
 * This module does not build ingress: it reads `ingress_lane_publications` to
 * answer "is this host published?", stores cache policy, and asks a purge
 * provider to invalidate. With no credentials a purge is a persisted
 * `not_configured` refusal.
 *
 * Register in `apps/api/tier/runtime/src/app.module.ts` beside `AutomationModule`.
 */
export class CdnModule extends createModuleContext(
    {
        imports: [DatabaseModule, RuntimeProjectAccessModule],
        controllers: [CdnController],
        providers: [
            // The repository yields the shared `DatabasePort` when a method
            // runs; `DatabaseModule` exports it, and it is extra context here.
            {
                provide: CdnRepository,
                useFactory: (
                    services: ServiceClientRegistry,
                    secrets: PlatformSecretShape
                ) =>
                    new CdnRepository.live(
                        new PeerReads(services, secrets, 'svc-runtime')
                    ),
                inject: [ServiceClients, PlatformSecret],
            },
            {
                provide: CdnPurgeProviderPort,
                useClass: CdnPurgeProviderPort.live,
            },
            { provide: CdnService, useClass: CdnService.live },
        ],
    },
    DatabasePort
) {}
