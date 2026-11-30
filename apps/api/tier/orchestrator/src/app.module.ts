import {
    createModuleContext,
    EffectHost,
    EffectHostModule,
    EffectRuntimeModule,
} from '@deployer/nest-effect'
import { registerSchemaCodecs } from '@deployer/shared/config/drizzle/schema-codecs'
import { EnvModule } from '@deployer/shared/config/env/env.module'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import { AppLifecycleModule } from '@deployer/shared/core/modules/lifecycle/lifecycle.module'
import { NodeStateModule } from '@deployer/shared/core/modules/node-state/node-state.module'
import {
    DEPENDENCIES,
    PreflightModule,
    ServiceHealthModule,
    createInternalOrpcModule,
} from '@deployer/shared/server'

import { OrchestratorDomainModule } from './modules/orchestrator/orchestrator.module'
import { SetupClusterModule } from './modules/setup-cluster/cluster.module'
import { HandoverModule } from './modules/setup-handover/handover.module'
import { SetupHealthModule } from './modules/setup-health/setup-health.module'
import { SetupIngressModule } from './modules/setup-ingress/setup-ingress.module'
import { SetupInstallModule } from './modules/setup-install/setup-install.module'
import { SetupProgressModule } from './modules/setup-progress/progress.module'
import { SetupSessionModule } from './modules/setup-session/setup-session.module'
import { WizardModule } from './modules/setup-wizard/wizard.module'

registerSchemaCodecs()

/**
 * The orchestrator host: the same taxonomy as every tier service, no special app.
 *
 * It owns the boot decision, so it must be able to answer BEFORE the thing it
 * gates exists. That rules out both the global Postgres (the orchestrator is the
 * one that releases it) and auth. Node state is the node's own SQLite, available
 * from the first millisecond, which is why `NodeStateModule` — not
 * `DatabaseModule` — is imported here.
 */
export class OrchestratorServiceModule extends createModuleContext({
    imports: [
        EnvModule,
        AppLifecycleModule.forRoot(),
        NodeStateModule,
        // The engine the provision procedure schedules the tier onto.
        CoreDockerModule,
        PreflightModule.forRoot({ dependencies: DEPENDENCIES.none }),
        ServiceHealthModule,
        EffectHostModule,
        createInternalOrpcModule({
            boundary: { service: 'svc-orchestrator' },
            extraContext: {
                inject: [EffectHost],
                resolve: (executionContext, host) => ({
                    'effect/context': host.contextFor(
                        executionContext.getClass()
                    ),
                }),
            },
        }),
        EffectRuntimeModule,
        // ── THE SETUP WIZARD'S SERVER SURFACE ──────────────────────────────
        // The wizard page stays in `apps/setup`; everything it reads or writes
        // (state, gate, stream, mesh, cluster founding, handover, ingress) is
        // owned here. Same module/controller/HTTP paths as before.
        SetupIngressModule,
        SetupHealthModule,
        SetupProgressModule,
        SetupClusterModule,
        WizardModule,
        HandoverModule,
        // The one-shot install job behind `ORCHESTRATOR_RUNS_INSTALL`.
        SetupInstallModule,
        // The only module that STARTS the setup side effects. Everything it
        // imports is inert until `SetupSessionService.start()` is called.
        SetupSessionModule,
        OrchestratorDomainModule,
    ],
}) {}
