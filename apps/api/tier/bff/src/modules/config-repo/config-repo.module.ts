import { createModuleContext } from '@deployer/nest-effect'

import { ConfigRepoController } from './controllers/config-repo.controller'
import { ConfigRepoService } from './services/config-repo.service'

/**
 * Configuration repository at the edge (H07 feature 1).
 *
 * Reads, writes and connection management forward to svc-project through the
 * global service-client registry (`ProjectReadsPort`); this module owns no
 * database row and adds only the platform-operator gate on writes. Mutations
 * are audited by the central `PlatformAuditInterceptor` fallback path (no
 * shared mapper edit required).
 */
export class ConfigRepoModule extends createModuleContext({
    controllers: [ConfigRepoController],
    providers: [
        { provide: ConfigRepoService, useClass: ConfigRepoService.live },
    ],
    exports: [ConfigRepoService],
}) {}
