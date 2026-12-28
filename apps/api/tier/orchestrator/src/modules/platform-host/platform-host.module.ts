import { createModuleContext } from '@deployer/nest-effect'
import { EnvModule } from '@deployer/shared/config/env/env.module'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { DatabaseProbeService } from '@deployer/shared/core/modules/database/services/database-probe.service'
import { NodeStateModule } from '@deployer/shared/core/modules/node-state/node-state.module'

import { OrchestratorPlatformInternalController } from './controllers/orchestrator-platform-internal.controller'
import { PlatformGovernanceRepository } from './repositories/platform-governance.repository'
import { PlatformBackupRepository } from './repositories/platform-backup.repository'
import { PlatformUpgradeRepository } from './repositories/platform-upgrade.repository'

/**
 * Peer write/read surface over the platform-owned control tables.
 *
 * Platform-owned tables live in the dedicated `platform_db` (role `platform`);
 * there is no shared-database mode. The DatabaseModule-provided
 * PlatformControlStore and the governance repository both bind that port.
 */
export class PlatformHostModule extends createModuleContext({
    imports: [DatabaseModule, EnvModule, NodeStateModule],
    controllers: [OrchestratorPlatformInternalController],
    providers: [
        {
            provide: PlatformGovernanceRepository,
            useClass: PlatformGovernanceRepository.live,
        },
        {
            provide: PlatformUpgradeRepository,
            useClass: PlatformUpgradeRepository.live,
        },
        {
            provide: PlatformBackupRepository,
            useClass: PlatformBackupRepository.live,
        },
        {
            provide: DatabaseProbeService,
            useClass: DatabaseProbeService.live,
        },
    ],
}) {}
