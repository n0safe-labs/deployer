import { createModuleContext } from '@deployer/nest-effect'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import { ManagedServicesModule } from '@deployer/shared/core/modules/managed-services/managed-services.module'
import { ManagedServices } from '@deployer/shared/core/modules/managed-services/managed-services.service'
import { LocalNodeConfig } from '@deployer/shared/core/modules/node-state/local-node-config.service'
import { NodeStateModule } from '@deployer/shared/core/modules/node-state/node-state.module'

import { SetupClusterModule } from '@/modules/setup-cluster/cluster.module'
import { ClusterOrchestratorService } from '@/modules/setup-cluster/services/cluster-orchestrator.service'
import { SetupHealthModule } from '@/modules/setup-health/setup-health.module'
import { SetupPhase } from '@/modules/setup-health/setup-phase/setup-phase.service'
import { SetupProgressModule } from '@/modules/setup-progress/progress.module'
import { OrchestrationStreamService } from '@/modules/setup-progress/services/orchestration-stream.service'

import { MeshOnboardingService } from './mesh-onboarding/mesh-onboarding.service'
import { SetupGateService } from './setup-gate/setup-gate.service'
import { WizardStateService } from './wizard-state/wizard-state.service'
import { WizardStreamService } from './wizard-stream.service'
import { WizardUpstreamService } from './wizard-upstream.service'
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
        ManagedServicesModule,
        SetupHealthModule,
        // The operator's progress timeline. Imported rather than provided here
        // because `cluster/` and `handover/` report on it too — see the module.
        SetupProgressModule,
        // The GATE starts the cluster phase, so this module needs the orchestrator.
        //
        // DIRECTION: wizard → cluster, and never the reverse. `SetupClusterModule`
        // does not import this one — it only publishes phases through
        // `SetupPhase` — which is what keeps the graph acyclic. The DI gate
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
        // `SetupGateService` and `WizardStateService` take `LocalNodeConfig`, not
        // the app-wide `NodeConfigRepository`: that one is agent-first, so `find()`
        // awaits the node agent and cannot be run with `Effect.runSync` — which is
        // exactly how the wizard reads it, from synchronous hooks. Onboarding runs
        // before a cluster exists, so the local row is the authoritative one.
        {
            provide: SetupGateService,
            useFactory: (
                ...deps: ConstructorParameters<typeof SetupGateService.live>
            ) => new SetupGateService.live(...deps),
            inject: [
                SetupPhase,
                LocalNodeConfig,
                EnvService,
                ManagedServices,
                ClusterOrchestratorService,
                OrchestrationStreamService,
            ],
        },
        {
            provide: MeshOnboardingService,
            useFactory: (env: EnvService) =>
                new MeshOnboardingService.live(env),
            inject: [EnvService],
        },
        {
            provide: WizardStateService,
            useFactory: (
                ...deps: ConstructorParameters<typeof WizardStateService.live>
            ) => new WizardStateService.live(...deps),
            inject: [LocalNodeConfig],
        },
        {
            provide: WizardUpstreamService,
            useFactory: (env: EnvService) =>
                new WizardUpstreamService.live(env),
            inject: [EnvService],
        },
        {
            provide: WizardStreamService,
            useFactory: (
                ...deps: ConstructorParameters<typeof WizardStreamService.live>
            ) => new WizardStreamService.live(...deps),
            inject: [WizardUpstreamService, SetupPhase],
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
