import { Logger } from '@nestjs/common'
import { Context } from 'effect'

import type { HandoverOrchestratorService } from '../setup-handover/services/handover-orchestrator.service'
import type { IngressHandoverService } from '../setup-handover/services/ingress-handover.service'
import type { BootstrapIngressService } from '../setup-ingress/services/bootstrap-ingress.service'
import type { SetupGateService } from '../setup-wizard/setup-gate.service'

/**
 * The explicit entry point for every setup side effect.
 *
 * ── WHY THIS EXISTS ─────────────────────────────────────────────────────────
 * The orchestrator boots on every node: a fresh one, a configured one, and a CI
 * box with no Docker engine. The setup modules used to do their work in
 * `onModuleInit`, which made a boot an implicit "run onboarding" instruction.
 * Their hooks are now `start()` / `bootstrap()` methods, and this service is the
 * one place that calls them, once, after the process is listening.
 *
 * ── WHAT ORDER, AND WHY ─────────────────────────────────────────────────────
 * 1. the bootstrap ingress — the wizard is reachable only through it;
 * 2. the wizard routes (`setup.<host>`, `web.<host>`) — written into the shared
 *    config volume, so the existing ingress picks them up;
 * 3. the handover subscription — BEFORE the gate opens, so the `launching` edge
 *    is never missed;
 * 4. the gate decision — reads `node_config` and either releases the wizard
 *    (`collecting`) or takes the restart path (`open()`).
 *
 * Nothing here is a timer and nothing polls: each step is a one-shot start.
 */
export class SetupSessionServiceImpl {
    private readonly logger = new Logger('SetupSessionService')
    private started = false

    constructor(
        private readonly ingress: BootstrapIngressService['Service'],
        private readonly routes: IngressHandoverService['Service'],
        private readonly gate: SetupGateService['Service'],
        private readonly handover: HandoverOrchestratorService['Service']
    ) {}

    /** Release the setup surface. Idempotent: `main.ts` calls it once, a restart reuses it. */
    async start(): Promise<void> {
        if (this.started) return
        this.started = true

        this.logger.log('Releasing the setup session')
        await this.ingress.bootstrap()
        await this.routes.bootstrap()
        this.handover.start()
        this.gate.start()
    }
}

/** The tag: what a module provides and a consumer asks for. */
export class SetupSessionService extends Context.Service<
    SetupSessionService,
    SetupSessionServiceImpl
>()('setup/SetupSessionService') {}

/** The one way to build it — the module's `useFactory` and a spec both call this. */
export const makeSetupSessionService = (
    ...args: ConstructorParameters<typeof SetupSessionServiceImpl>
): SetupSessionServiceImpl => new SetupSessionServiceImpl(...args)
