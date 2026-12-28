import { createModuleContext, serviceLifecycle } from '@deployer/nest-effect'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'

import { OrchestratorDomainModule } from '@/modules/orchestrator/orchestrator.module'
import { OrchestratorService } from '@/modules/orchestrator/orchestrator.service'
import { SetupCompletionService } from '@/modules/orchestrator/setup-completion.service'
import { SetupHealthModule } from '@/modules/setup-health/setup-health.module'
import { SetupPhase } from '@/modules/setup-health/setup-phase/setup-phase.service'
import { BootstrapIngressService } from '@/modules/setup-ingress/services/bootstrap-ingress.service'
import { SetupIngressModule } from '@/modules/setup-ingress/setup-ingress.module'
import { InstallJobService } from '@/modules/setup-install/install-job/install-job.service'
import { SetupInstallModule } from '@/modules/setup-install/setup-install.module'
import { ServiceDatabaseProvisioner } from '@/modules/service-release/service-database'
import { SetupProgressModule } from '@/modules/setup-progress/progress.module'
import { OrchestrationStreamService } from '@/modules/setup-progress/services/orchestration-stream.service'
import { SetupGateService } from '@/modules/setup-wizard/setup-gate/setup-gate.service'
import { WizardStreamService } from '@/modules/setup-wizard/wizard-stream.service'
import { WizardUpstreamService } from '@/modules/setup-wizard/wizard-upstream.service'
import { WizardModule } from '@/modules/setup-wizard/wizard.module'

import { ApiReadinessWatcherService } from './services/api-readiness-watcher/api-readiness-watcher.service'
import { HandoverOrchestratorService } from './services/handover-orchestrator/handover-orchestrator.service'
import { IngressHandoverService } from './services/ingress-handover/ingress-handover.service'

/**
 * The handover half of setup: hand the entry port to the full API, then exit.
 *
 * ── WHAT IT OWNS ─────────────────────────────────────────────────────────────
 * Exactly the two things that must happen AFTER the API is green and BEFORE
 * this process exits:
 *
 *   `IngressHandoverService`      rewrites `dynamic-api.yml` and
 *                                 `dynamic-setup.yml` — the only two ingress
 *                                 files setup is allowed to write.
 *   `ApiReadinessWatcherService`  polls `/health/ready` — the gate.
 *   `HandoverOrchestratorService` asks the boot authority to provision and hands
 *                                 over, then sequences the rest in the order plan
 *                                 §9.3 requires, as a retry-safe RxJS pipeline.
 *
 * ── LOCAL PROVISIONING IS IN-PROCESS ─────────────────────────────────────────
 * The orchestrator owns Docker/swarm: its phase runner schedules the tier once the
 * handover has advanced the phase. A local install provisions its databases and
 * first admin in-process (`InstallJobService` + `ServiceDatabaseProvisioner`)
 * before releasing the tier; remote joins and restarts still deliver their
 * trigger to the API.
 *
 * ── WHY IT IMPORTS `SetupHealthModule`, NOT `SetupClusterModule` ─────────────
 * The handover is TRIGGERED BY the gate opening — a phase EDGE on
 * `SetupPhase`, published by `SetupGateService` in `WizardModule`. The
 * cluster module is not a dependency: it only advances the phase to
 * `collecting`, which is what makes the wizard available to open the gate in the
 * first place.
 *
 * (An earlier version subscribed to `ClusterOrchestratorService.stream$` instead,
 * which scheduled the API before the operator had supplied a database.)
 *
 * ── WHY IT IMPORTS `WizardModule` RATHER THAN REDECLARING AN HTTP CLIENT ─────
 * `WizardUpstreamService` already owns "where the API answers and how to reach
 * it" — including trailing-slash normalization and the 503-when-unreachable
 * translation. `ApiReadinessWatcherService` needs exactly that, so it consumes
 * the existing service instead of a second fetch wrapper that would drift.
 *
 * ── WHY `CoreDockerModule` IS NOT IMPORTED HERE ────────────────────────────────
 * It is `@Global()`, registered by `SetupClusterModule` with this app's engine
 * configuration. Importing it again would register a second wiring of the same
 * client.
 *
 * ── WHY `SetupIngressModule` IS IMPORTED ───────────────────────────────────
 * The handover RELEASES the entry port so the swarm incarnation of the ingress
 * can bind it (`BootstrapIngressService.releaseEntryPort`). That service owns the
 * ingress process, so it is imported rather than reimplemented here — one owner,
 * one place where the port changes hands.
 */
export class HandoverModule extends createModuleContext({
    imports: [
        EnvModule,
        SetupHealthModule,
        SetupIngressModule,
        SetupProgressModule,
        WizardModule,
        // In-process local install provisioning (InstallJobService).
        SetupInstallModule,
        // The handover calls `SetupCompletionService` and `OrchestratorService`
        // directly: both live in this process now.
        OrchestratorDomainModule,
    ],
    providers: [
        {
            provide: IngressHandoverService,
            useFactory: (
                ...deps: ConstructorParameters<
                    typeof IngressHandoverService.live
                >
            ) => new IngressHandoverService.live(...deps),
            inject: [EnvService],
        },
        {
            provide: ApiReadinessWatcherService,
            useFactory: (
                ...deps: ConstructorParameters<
                    typeof ApiReadinessWatcherService.live
                >
            ) => new ApiReadinessWatcherService.live(...deps),
            inject: [WizardUpstreamService],
        },
        {
            provide: HandoverOrchestratorService,
            useFactory: (
                ...deps: ConstructorParameters<
                    typeof HandoverOrchestratorService.live
                >
            ) => new HandoverOrchestratorService.live(...deps),
            inject: [
                ApiReadinessWatcherService,
                IngressHandoverService,
                SetupPhase,
                SetupGateService,
                BootstrapIngressService,
                OrchestrationStreamService,
                WizardStreamService,
                EnvService,
                OrchestratorService,
                SetupCompletionService,
                InstallJobService,
                ServiceDatabaseProvisioner,
            ],
        },
        serviceLifecycle(HandoverOrchestratorService),
    ],
    exports: [HandoverOrchestratorService, IngressHandoverService],
}) {}
