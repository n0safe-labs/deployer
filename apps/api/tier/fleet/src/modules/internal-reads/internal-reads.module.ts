import { createModuleContext } from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { PublishedIngressStore } from '@deployer/shared/core/modules/traefik/services/published-ingress-store.service'
import { TraefikCoreModule } from '@deployer/shared/core/modules/traefik/traefik.module'

import { InternalReadsInternalController } from './controllers/internal-reads-internal.controller'
import { InternalReadsRepository } from './repositories/internal-reads.repository'

/**
 * Peer-only read projections over fleet-owned tables.
 */
export class InternalReadsModule extends createModuleContext(
    {
        imports: [DatabaseModule, TraefikCoreModule],
        controllers: [InternalReadsInternalController],
        providers: [
            {
                provide: InternalReadsRepository,
                useClass: InternalReadsRepository.live,
            },
            // `TraefikIngressConfigService.buildDynamicConfig` yields this store; TraefikCoreModule
            // provides it without exporting it, so the module that serves the built config declares
            // its own stateless instance (the store only reads active publications).
            {
                provide: PublishedIngressStore,
                useClass: PublishedIngressStore.live,
            },
        ],
    },
    DatabasePort
) {}
