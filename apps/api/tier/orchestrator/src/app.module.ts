import {
    createModuleContext,
    EffectHost,
    EffectHostModule,
    EffectRuntimeModule,
} from '@deployer/nest-effect'
import { registerSchemaCodecs } from '@deployer/shared/config/drizzle/schema-codecs'
import { EnvModule } from '@deployer/shared/config/env/env.module'
import { BootstrapModule } from '@deployer/shared/core/modules/bootstrap/bootstrap.module'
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
import { PlatformHostModule } from './modules/platform-host/platform-host.module'
import { SetupClusterModule } from './modules/setup-cluster/cluster.module'
import { SetupEngineModule } from './modules/setup-engine/setup-engine.module'
import { HandoverModule } from './modules/setup-handover/handover.module'
import { SetupHealthModule } from './modules/setup-health/setup-health.module'
import { SetupIngressModule } from './modules/setup-ingress/setup-ingress.module'
import { SetupInstallModule } from './modules/setup-install/setup-install.module'
import { SetupProgressModule } from './modules/setup-progress/progress.module'
import { SetupSessionModule } from './modules/setup-session/setup-session.module'
import { WizardModule } from './modules/setup-wizard/wizard.module'

registerSchemaCodecs()

/**
 * Whether this process runs the platform's boot pipeline (restart-path global
 * migrations + optional default admin) and the platform supervisors.
 *
 * Phase 2/3 of `docs/architecture/bff-v2-migration.md`: the BFF no longer owns
 * either. On by default — a configured node needs its pending migrations applied
 * before it reports ready. `ORCHESTRATOR_RUNS_PLATFORM=false` keeps the graph
 * free of Postgres and the engine, which is what the boot spec proves.
 */
const RUNS_PLATFORM_BOOT = process.env.ORCHESTRATOR_RUNS_PLATFORM !== 'false'

/**
 * The orchestrator host: the same taxonomy as every tier service, no special app.
 *
 * It owns the boot decision and the platform's boot side effects. The decision
 * must answer BEFORE the thing it gates exists, so auth is never imported and
 * the database is only touched by the boot pipeline, which returns before any
 * query when the node is not `setup_done`. Node state is the node's own SQLite,
 * available from the first millisecond.
 */
export class OrchestratorServiceModule extends createModuleContext({
    imports: [
        EnvModule,
        AppLifecycleModule.forRoot(),
        NodeStateModule,
        // ── THE BOOT PIPELINE AND THE PLATFORM SUPERVISORS ─────────────────
        // Global migrations + optional default admin on the restart path, and
        // the Postgres/Redis/Traefik/managed-web supervisors. Both moved here
        // from the BFF (phases 2–3 of bff-v2-migration.md).
        ...(RUNS_PLATFORM_BOOT ? [BootstrapModule] : []),
        ...(RUNS_PLATFORM_BOOT ? [PlatformHostModule] : []),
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
        // In-process local install provisioning, deployed by HandoverModule.
        SetupInstallModule,
        // The only module that STARTS the setup side effects. Everything it
        // imports is inert until `SetupSessionService.start()` is called.
        SetupSessionModule,
        // The contract-first setup engine: journal + revisioned session on top
        // of the same gate/cluster/handover pipeline. The wizard module stays
        // registered during the transition.
        SetupEngineModule,
        OrchestratorDomainModule,
    ],
}) {}
