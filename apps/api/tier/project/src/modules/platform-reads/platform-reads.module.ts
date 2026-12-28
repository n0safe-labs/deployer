import { createModuleContext, effectHostProvider } from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { PlatformReadsInternalController } from './controllers/platform-reads-internal.controller'
import { PlatformReadsRepository } from './repositories/platform-reads.repository'

/**
 * Read-only peer projections over the project-owned aggregates: platform
 * inventory counts, service labels and published status pages.
 */
export class PlatformReadsModule extends createModuleContext(
    {
        imports: [DatabaseModule],
        controllers: [PlatformReadsInternalController],
        providers: [
            effectHostProvider(),
            {
                provide: PlatformReadsRepository,
                useClass: PlatformReadsRepository.live,
            },
        ],
        exports: [],
    },
    DatabasePort
) {}
