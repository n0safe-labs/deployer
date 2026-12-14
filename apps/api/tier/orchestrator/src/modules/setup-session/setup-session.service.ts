import { Logger } from '@nestjs/common'
import { Context, Effect } from 'effect'

import type { LocalNodeConfig } from '@deployer/shared/core/modules/node-state/local-node-config.service'

import type { HandoverOrchestratorService } from '../setup-handover/services/handover-orchestrator/handover-orchestrator.service'
import type { IngressHandoverService } from '../setup-handover/services/ingress-handover/ingress-handover.service'
import type { SetupPhase } from '../setup-health/setup-phase/setup-phase.service'
import type { BootstrapIngressService } from '../setup-ingress/services/bootstrap-ingress.service'
import type { SetupGateService } from '../setup-wizard/setup-gate/setup-gate.service'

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
class SetupSessionServiceImpl {
    private readonly logger = new Logger('SetupSessionService')
    private started = false

    constructor(
        private readonly ingress: BootstrapIngressService['Service'],
        private readonly routes: IngressHandoverService['Service'],
        private readonly gate: SetupGateService['Service'],
        private readonly handover: HandoverOrchestratorService['Service'],
        private readonly nodeConfig: LocalNodeConfig['Service'],
        private readonly phases: SetupPhase['Service']
    ) {}

    /** Release the setup surface. Idempotent: `main.ts` calls it once, a restart reuses it. */
    async start(): Promise<void> {
        if (this.started) return
        this.started = true

        // ── A CONFIGURED NODE GETS ONLY THE SUBSCRIPTION ──────────────────────
        // The bootstrap ingress publishes the entry port, and on a live platform
        // the promoted ingress owns it: starting it again is a failed pull at
        // best and a fight over the socket at worst. `node_config` is the
        // authority. Only the handover subscription is armed, which keeps the
        // operator's retry reachable without re-opening a wizard.
        if (this.configured()) {
            this.logger.log(
                'Node is configured — arming the handover subscription only'
            )
            // The wizard's read model must not report the boot default
            // ("awaiting / setup has not started") on a platform that is already
            // serving. `ready` is the terminal setup phase, not the API's phase.
            this.phases.record(
                'ready',
                'Setup is already complete — the platform is serving'
            )
            this.handover.start()
            // `setup.<host>` must answer, not 502: rewrite it at the API's done
            // page. The container that served the wizard has stopped on purpose.
            await this.handover.withdraw()
            return
        }

        this.logger.log('Releasing the setup session')
        await this.ingress.bootstrap()
        await this.routes.bootstrap()
        this.handover.start()
        this.gate.start()
    }

    /** `setup_done` is the durable record; an unreadable row means "not configured". */
    private configured(): boolean {
        try {
            return (
                Effect.runSync(this.nodeConfig.find())?.setupState ===
                'setup_done'
            )
        } catch {
            return false
        }
    }
}

/** The tag: what a module provides and a consumer asks for. */
export class SetupSessionService extends Context.Service<
    SetupSessionService,
    SetupSessionServiceImpl
>()('orchestrator/SetupSessionService') {
    static readonly live = SetupSessionServiceImpl
}
