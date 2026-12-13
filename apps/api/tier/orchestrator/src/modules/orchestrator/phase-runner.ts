import { Logger } from '@nestjs/common'
import { Effect } from 'effect'

import {
    nextPhaseFromHealth,
    probeServices,
    type FetchLike,
} from '@deployer/orchestrator'

import type { OrchestratorShape } from './orchestrator.service'
import type { ProvisioningService } from '../provisioning/provisioning/provisioning.service'

const DEFAULT_INTERVAL_MS = 2_000

export interface PhaseRunnerOptions {
    readonly intervalMs?: number
    readonly timeoutMs?: number
    readonly fetchImpl?: FetchLike
}

/**
 * Moves the node on evidence, not on a timer.
 *
 * While the phase is `launching`, a swarm node provisions the tier ONCE and then
 * advances to `ready`; compose already has its containers, so it advances
 * directly. While the phase is `ready`, every tick asks the five services for
 * readiness; once all answer, the orchestrator advances to `running` and the loop
 * stops. Nothing else auto-advances.
 *
 * The loop is the only writer of these transitions, so a service that flaps cannot
 * rewind the phase — `advance()` alone enforces forward-only.
 */
export class PhaseRunner {
    private readonly logger = new Logger('PhaseRunner')
    private timer: ReturnType<typeof setInterval> | undefined
    private ticking = false

    constructor(
        private readonly orchestrator: OrchestratorShape,
        private readonly provisioning: ProvisioningService['Service'],
        private readonly options: PhaseRunnerOptions = {}
    ) {}

    start(): void {
        if (this.timer !== undefined) return
        this.timer = setInterval(
            () => void this.tick(),
            this.options.intervalMs ?? DEFAULT_INTERVAL_MS
        )
        // Never hold the process open for the poller alone.
        this.timer.unref()
    }

    stop(): void {
        if (this.timer === undefined) return
        clearInterval(this.timer)
        this.timer = undefined
    }

    /** One reconcile-and-maybe-advance; public so the loop has a direct test. */
    async tick(): Promise<void> {
        if (this.ticking) return
        this.ticking = true
        try {
            // The durable setup state may have changed under us (the wizard
            // finished while this process was already up), so take the boot
            // decision first: it is what moves `collecting` to the tier.
            const status = Effect.runSync(this.orchestrator.reconcile())
            const { phase } = status

            // ── LAUNCHING: PROVISION (SWARM) OR RELEASE (COMPOSE) ──────────────
            // A configured swarm node lands here; the runner is what creates the
            // tier, so a failure keeps the phase and the next tick retries.
            if (phase === 'launching') {
                if (status.mode === 'swarm') {
                    try {
                        await Effect.runPromise(
                            this.provisioning.provision(null)
                        )
                    } catch (error: unknown) {
                        const reason =
                            error instanceof Error
                                ? error.message
                                : String(error)
                        this.logger.warn(
                            `Tier provisioning failed — keeping ${phase} and retrying: ${reason}`
                        )
                        return
                    }
                    Effect.runSync(
                        this.orchestrator.advance('ready', 'tier provisioned')
                    )
                } else {
                    // Compose already started its containers; there is nothing for
                    // the orchestrator to schedule in this mode.
                    Effect.runSync(
                        this.orchestrator.advance(
                            'ready',
                            'compose owns the tier'
                        )
                    )
                }
                return
            }

            if (phase !== 'ready') return

            const healthy = await probeServices(
                this.options.fetchImpl,
                this.options.timeoutMs
            )
            const next = nextPhaseFromHealth({ phase, healthy })
            if (next === phase) return

            Effect.runSync(
                this.orchestrator.advance(next, 'every service is healthy')
            )
            this.stop()
        } finally {
            this.ticking = false
        }
    }
}
