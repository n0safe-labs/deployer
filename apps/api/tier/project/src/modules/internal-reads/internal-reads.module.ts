import { createModuleContext, effectHostProvider } from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { InternalReadsInternalController } from './controllers/internal-reads-internal.controller'
import { InternalReadsRepository } from './repositories/internal-reads.repository'

/**
 * Read-only peer projections over project-owned aggregates. Nothing imports
 * this module, so it exports nothing.
 */
export class InternalReadsModule extends createModuleContext(
    {
        imports: [DatabaseModule],
        controllers: [InternalReadsInternalController],
        providers: [
            effectHostProvider(),
            {
                provide: InternalReadsRepository,
                useClass: InternalReadsRepository.live,
            },
        ],
        exports: [],
    },
    DatabasePort
) {}
