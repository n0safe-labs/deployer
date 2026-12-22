import { createModuleContext } from '@deployer/nest-effect'
import { LocalDatabase, type LocalDatabaseShape } from '@deployer/node-state'
import { NodeStateModule } from '@deployer/shared/core/modules/node-state/node-state.module'

import { CanaryUpgradeController } from './canary-upgrade.controller'
import {
    CanaryAgentPort,
    CanaryClockPort,
    CanaryProvisionerPort,
    CanarySoakPort,
    MigrationCompatibilityPreflightPort,
} from './canary-upgrade.ports'
import { CanaryUpgradeRepository } from './canary-upgrade.repository'
import { CanaryUpgradeService } from './canary-upgrade.service'

/**
 * Pull-by-agent canary self-upgrade control plane, self-contained under
 * `modules/canary-upgrade`.
 *
 * Not yet imported by the root app module; the primary integration registers
 * this module (see the I06 handoff snippet) after the shared wiring pass.
 */
export class CanaryUpgradeModule extends createModuleContext({
    imports: [NodeStateModule],
    controllers: [CanaryUpgradeController],
    providers: [
        {
            provide: CanaryUpgradeRepository,
            useFactory: (database: LocalDatabaseShape) =>
                new CanaryUpgradeRepository.live(database),
            inject: [LocalDatabase],
        },
        {
            provide: CanaryProvisionerPort,
            useClass: CanaryProvisionerPort.live,
        },
        { provide: CanaryAgentPort, useClass: CanaryAgentPort.live },
        { provide: CanarySoakPort, useClass: CanarySoakPort.live },
        {
            provide: MigrationCompatibilityPreflightPort,
            useClass: MigrationCompatibilityPreflightPort.live,
        },
        { provide: CanaryClockPort, useClass: CanaryClockPort.live },
        { provide: CanaryUpgradeService, useClass: CanaryUpgradeService.live },
    ],
    exports: [CanaryUpgradeService],
}) {}
