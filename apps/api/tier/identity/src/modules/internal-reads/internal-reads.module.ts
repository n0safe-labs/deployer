import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { IdentityInternalReadsController } from './controllers/identity-internal-reads.controller'
import { IdentityInternalReadsRepository } from './repositories/identity-internal-reads.repository'

/**
 * Peer-only read surface over identity-owned `organization_member` and `user`
 * rows. Nothing imports this module, so it exports nothing.
 */
export class IdentityInternalReadsDomainModule extends createModuleContext(
    {
        controllers: [IdentityInternalReadsController],
        providers: [
            {
                provide: IdentityInternalReadsRepository,
                useClass: IdentityInternalReadsRepository.live,
            },
        ],
    },
    DatabasePort
) {}
