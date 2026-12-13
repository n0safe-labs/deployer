import { createModuleContext } from '@deployer/nest-effect'
import { LocalNodeConfig } from '@deployer/shared/core/modules/node-state/local-node-config.service'

import { HandoverModule } from '../setup-handover/handover.module'
import { HandoverOrchestratorService } from '../setup-handover/services/handover-orchestrator/handover-orchestrator.service'
import { IngressHandoverService } from '../setup-handover/services/ingress-handover/ingress-handover.service'
import { SetupHealthModule } from '../setup-health/setup-health.module'
import { SetupPhase } from '../setup-health/setup-phase/setup-phase.service'
import { BootstrapIngressService } from '../setup-ingress/services/bootstrap-ingress.service'
import { SetupIngressModule } from '../setup-ingress/setup-ingress.module'
import { SetupGateService } from '../setup-wizard/setup-gate/setup-gate.service'
import { WizardModule } from '../setup-wizard/wizard.module'

import { SetupSessionService } from './setup-session.service'

/**
 * The one module that is allowed to START setup.
 *
 * Every moved setup module is inert at boot; this module provides the service
 * `main.ts` calls after the port binds, and it is the only caller of their
 * `start()` / `bootstrap()` entry points.
 *
 * `LocalNodeConfig` is the LOCAL row: the decision "is this node configured?" is
 * answered synchronously, before the node agent (which the app-wide repository
 * asks first) has any say.
 */
export class SetupSessionModule extends createModuleContext({
    imports: [
        SetupIngressModule,
        SetupHealthModule,
        WizardModule,
        HandoverModule,
    ],
    providers: [
        {
            provide: SetupSessionService,
            useFactory: (
                ...deps: ConstructorParameters<typeof SetupSessionService.live>
            ) => new SetupSessionService.live(...deps),
            inject: [
                BootstrapIngressService,
                IngressHandoverService,
                SetupGateService,
                HandoverOrchestratorService,
                LocalNodeConfig,
                SetupPhase,
            ],
        },
    ],
    exports: [SetupSessionService],
}) {}
