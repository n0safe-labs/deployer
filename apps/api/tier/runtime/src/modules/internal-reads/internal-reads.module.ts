import { createModuleContext } from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { InternalReadsInternalController } from './controllers/internal-reads-internal.controller'
import { InternalReadsRepository } from './repositories/internal-reads.repository'

/**
 * Peer-only reads over runtime-owned deployment, rollback and schedule rows.
 *
 * The repository yields the shared `DatabasePort` when a method runs;
 * `DatabaseModule` exports it, and it is extra context here.
 */
export class InternalReadsModule extends createModuleContext(
    {
        imports: [DatabaseModule],
        controllers: [InternalReadsInternalController],
        providers: [
            {
                provide: InternalReadsRepository,
                useClass: InternalReadsRepository.live,
            },
        ],
    },
    DatabasePort
) {}
