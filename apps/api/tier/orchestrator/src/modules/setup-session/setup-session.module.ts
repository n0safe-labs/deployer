import { createModuleContext } from '@deployer/nest-effect'
import { NodeConfigRepository } from '@deployer/node-state'
import { NodeStateModule } from '@deployer/shared/core/modules/node-state/node-state.module'

import { HandoverModule } from '../setup-handover/handover.module'
import { HandoverOrchestratorService } from '../setup-handover/services/handover-orchestrator.service'
import { IngressHandoverService } from '../setup-handover/services/ingress-handover.service'
import { BootstrapIngressService } from '../setup-ingress/services/bootstrap-ingress.service'
import { SetupIngressModule } from '../setup-ingress/setup-ingress.module'
import { SetupGateService } from '../setup-wizard/setup-gate.service'
import { WizardModule } from '../setup-wizard/wizard.module'

import {
    makeSetupSessionService,
    SetupSessionService,
} from './setup-session.service'

/**
 * The one module that is allowed to START setup.
 *
 * Every moved setup module is inert at boot; this module provides the service
 * `main.ts` calls after the port binds, and it is the only caller of their
 * `start()` / `bootstrap()` entry points.
 */
export class SetupSessionModule extends createModuleContext({
    imports: [NodeStateModule, SetupIngressModule, WizardModule, HandoverModule],
    providers: [
        {
            provide: SetupSessionService,
            useFactory: makeSetupSessionService,
            inject: [
                BootstrapIngressService,
                IngressHandoverService,
                SetupGateService,
                HandoverOrchestratorService,
                NodeConfigRepository,
            ],
        },
    ],
    exports: [SetupSessionService],
}) {}
