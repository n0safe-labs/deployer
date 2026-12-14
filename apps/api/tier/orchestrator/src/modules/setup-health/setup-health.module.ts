import { HealthIndicatorService, TerminusModule } from '@nestjs/terminus'

import { createModuleContext } from '@deployer/nest-effect'

import { SetupHealthController } from './setup-health.controller'
import {
    SetupPhase,
    type SetupPhaseShape,
} from './setup-phase/setup-phase.service'
import {
    SetupReadinessIndicator,
    type SetupReadinessIndicatorShape,
} from './setup-readiness/setup-readiness.indicator'

/**
 * Health and lifecycle-phase ownership for the setup app.
 *
 * `SetupPhase` is EXPORTED because the cluster, collect and handover
 * modules all advance the phase — it is the single source of truth the compose
 * gate reads, so it must have exactly one instance per process.
 *
 * ── WHY TERMINUS'S OWN LOGGER IS DISABLED ───────────────────────────────────
 * `HealthCheckService.check()` logs `"Health Check has failed!"` at ERROR *and
 * then* throws — before this module's controller can decide how to present the
 * result. For the API that is fine (a failing indicator means something is
 * broken), but for this app it is wrong by construction: the gate is DESIGNED to
 * report 503 for the whole of onboarding, and compose probes it every 10s.
 *
 * Leaving it on produced an ERROR every 10 seconds describing the correct,
 * expected state — which buries the real failures it is supposed to surface.
 *
 * `logger: false` is Terminus's supported way to turn that off. The controller
 * still emits ONE line per transition (see `SetupPhase.publish`), so the
 * phase changes remain visible without the per-probe repetition.
 */
export class SetupHealthModule extends createModuleContext({
    imports: [TerminusModule.forRoot({ logger: false })],
    controllers: [SetupHealthController],
    providers: [
        {
            provide: SetupPhase,
            useFactory: () => new SetupPhase.live(),
        },
        {
            provide: SetupReadinessIndicator,
            useFactory: (
                health: HealthIndicatorService,
                phases: SetupPhaseShape
            ): SetupReadinessIndicatorShape =>
                new SetupReadinessIndicator.live(health, phases),
            inject: [HealthIndicatorService, SetupPhase],
        },
    ],
    exports: [SetupPhase],
}) {}
