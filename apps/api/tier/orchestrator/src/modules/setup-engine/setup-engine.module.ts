import { createModuleContext } from '@deployer/nest-effect'
import { LocalDatabase } from '@deployer/node-state'
import type { LocalDatabaseShape } from '@deployer/node-state'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import { DatabaseProbeService } from '@deployer/shared/core/modules/database/services/database-probe.service'
import { LocalNodeConfig } from '@deployer/shared/core/modules/node-state/local-node-config.service'

import { SetupClusterModule } from '@/modules/setup-cluster/cluster.module'
import { HandoverModule } from '@/modules/setup-handover/handover.module'
import { HandoverOrchestratorService } from '@/modules/setup-handover/services/handover-orchestrator/handover-orchestrator.service'
import { SetupHealthModule } from '@/modules/setup-health/setup-health.module'
import { SetupPhase } from '@/modules/setup-health/setup-phase/setup-phase.service'
import { SetupProgressModule } from '@/modules/setup-progress/progress.module'
import { OrchestrationStreamService } from '@/modules/setup-progress/services/orchestration-stream.service'
import { SetupGateService } from '@/modules/setup-wizard/setup-gate/setup-gate.service'
import { WizardModule } from '@/modules/setup-wizard/wizard.module'

import { SetupSessionController } from './controllers/setup-session.controller'
import { SetupRunRepository } from './repositories/setup-run.repository'
import { SetupEventsService } from './services/setup-events.service'
import { SetupRunService } from './services/setup-run.service'
import { SetupSnapshotService } from './services/setup-snapshot.service'

/**
 * The contract-first setup engine.
 *
 * It composes the EXISTING gate/cluster/handover pipeline and adds the one
 * thing the old wizard did not have: a durable run journal + revisioned draft.
 * The legacy `setupAppContract`/wizard module stays imported by the root during
 * the transition; both read the same node row and the same phase.
 */
export class SetupEngineModule extends createModuleContext({
    imports: [
        EnvModule,
        SetupHealthModule,
        SetupProgressModule,
        SetupClusterModule,
        WizardModule,
        HandoverModule,
    ],
    controllers: [SetupSessionController],
    providers: [
        {
            provide: SetupRunRepository,
            useFactory: (database: LocalDatabaseShape) =>
                new SetupRunRepository.live(database),
            inject: [LocalDatabase],
        },
        {
            provide: SetupSnapshotService,
            useFactory: (
                ...deps: ConstructorParameters<typeof SetupSnapshotService.live>
            ) => new SetupSnapshotService.live(...deps),
            inject: [
                SetupRunRepository,
                SetupPhase,
                LocalNodeConfig,
                OrchestrationStreamService,
            ],
        },
        {
            provide: SetupEventsService,
            useFactory: (
                ...deps: ConstructorParameters<typeof SetupEventsService.live>
            ) => new SetupEventsService.live(...deps),
            inject: [
                OrchestrationStreamService,
                SetupPhase,
                SetupSnapshotService,
                SetupRunRepository,
            ],
        },
        {
            provide: SetupRunService,
            useFactory: (
                ...deps: ConstructorParameters<typeof SetupRunService.live>
            ) => new SetupRunService.live(...deps),
            inject: [
                SetupRunRepository,
                SetupPhase,
                SetupGateService,
                HandoverOrchestratorService,
                LocalNodeConfig,
                SetupSnapshotService,
                EnvService,
            ],
        },
        {
            provide: DatabaseProbeService,
            useClass: DatabaseProbeService.live,
        },
    ],
    exports: [SetupRunService, SetupSnapshotService, SetupEventsService],
}) {}
