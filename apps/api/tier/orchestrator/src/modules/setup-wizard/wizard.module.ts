import { createModuleContext } from '@deployer/nest-effect'
import { NodeConfigRepository } from '@deployer/node-state'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import { NodeStateModule } from '@deployer/shared/core/modules/node-state/node-state.module'

import { SetupClusterModule } from '@/modules/setup-cluster/cluster.module'
import { ClusterOrchestratorService } from '@/modules/setup-cluster/services/cluster-orchestrator.service'
import { SetupHealthModule } from '@/modules/setup-health/setup-health.module'
import { SetupPhaseService } from '@/modules/setup-health/setup-phase.service'
import { SetupProgressModule } from '@/modules/setup-progress/progress.module'
import { OrchestrationStreamService } from '@/modules/setup-progress/services/orchestration-stream.service'

import {
    makeMeshOnboardingService,
    MeshOnboardingService,
} from './mesh-onboarding.service'
import { NODE_CONFIG_READER, NODE_CONFIG_STORE } from './node-config.port'
import { makeSetupGateService, SetupGateService } from './setup-gate.service'
import {
    makeWizardStateService,
    WizardStateService,
} from './wizard-state.service'
import {
    makeWizardStreamService,
    WizardStreamService,
} from './wizard-stream.service'
import {
    makeWizardUpstreamService,
    WizardUpstreamService,
} from './wizard-upstream.service'
import { WizardController } from './wizard.controller'

/**
 * The wizard half of setup: the wizard state, gate, mesh reads and stream.
 *
 * The onboarding PAGE stays in `apps/setup` (its SSR views and Vite wiring are
 * a UI concern); this module owns everything the page reads from and writes to.
 */
export class WizardModule extends createModuleContext({
    imports: [
        EnvModule,
        SetupHealthModule,
        // The operator's progress timeline. Imported rather than provided here
        // because `cluster/` and `handover/` report on it too — see the module.
        SetupProgressModule,
        // The GATE starts the cluster phase, so this module needs the orchestrator.
        //
        // DIRECTION: wizard → cluster, and never the reverse. `SetupClusterModule`
        // does not import this one — it only publishes phases through
        // `SetupPhaseService` — which is what keeps the graph acyclic. The DI gate
        // (`check-di-graph.ts`) enforces that.
        SetupClusterModule,
        // The gate persists the wizard's choices into the SHARED `node_config` row
        // (the same SQLite file the API reads), so it needs the repositories. The
        // registration is passed in rather than imported ambiently, exactly as
        // `SetupClusterModule` does — the app owns the file path.
        NodeStateModule,
    ],
    controllers: [WizardController],
    providers: [
        // ── THE NARROW PORTS ARE BOUND TO THE REAL REPOSITORY ───────────────────
        // `SetupGateService` and `WizardStateService` take `NodeConfigStore` /
        // `NodeConfigReader` (a `Pick` of the repository) instead of the class, so
        // their specs can stub them without a private `localDb`. A `Pick` is a TYPE,
        // and Nest resolves by runtime token — an interface/type alias has none — so
        // the binding has to be explicit or the graph fails with
        // "Nest can't resolve dependencies of the SetupGateService".
        //
        // `useExisting` (not `useClass`) so there is still exactly ONE instance: the
        // `NodesModule` export is the single source, and `useClass` would construct a
        // second repository over the same file.
        {
            provide: NODE_CONFIG_STORE,
            useExisting: NodeConfigRepository,
        },
        {
            provide: NODE_CONFIG_READER,
            useExisting: NodeConfigRepository,
        },
        {
            provide: SetupGateService,
            useFactory: makeSetupGateService,
            inject: [
                SetupPhaseService,
                NODE_CONFIG_STORE,
                EnvService,
                ClusterOrchestratorService,
                OrchestrationStreamService,
            ],
        },
        {
            provide: MeshOnboardingService,
            useFactory: (env: EnvService) => makeMeshOnboardingService(env),
            inject: [EnvService],
        },
        {
            provide: WizardStateService,
            useFactory: makeWizardStateService,
            inject: [NODE_CONFIG_READER],
        },
        {
            provide: WizardUpstreamService,
            useFactory: makeWizardUpstreamService,
            inject: [EnvService],
        },
        {
            provide: WizardStreamService,
            useFactory: makeWizardStreamService,
            inject: [WizardUpstreamService, SetupPhaseService],
        },
    ],
    exports: [
        SetupGateService,
        MeshOnboardingService,
        WizardStateService,
        WizardUpstreamService,
        WizardStreamService,
    ],
}) {}
