import { Logger } from '@nestjs/common'
import { Effect } from 'effect'

import {
    nextPhaseFromHealth,
    PROBED_SERVICES,
    probeServices,
    type FetchLike,
} from '@deployer/orchestrator'

import type { OrchestratorShape } from './orchestrator.service'
import type { ProvisioningService } from '../provisioning/provisioning.service'

const DEFAULT_INTERVAL_MS = 2_000
const PROBE_LOG_INTERVAL_MS = 30_000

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
    private readonly failingSince = new Map<string, number>()
    private readonly lastFailureLogAt = new Map<string, number>()
    private lastUnhealthyKey: string | undefined
    private lastUnhealthySummaryAt = 0
    private probeAttempts = 0

    constructor(
        private readonly orchestrator: OrchestratorShape,
        private readonly provisioning: ProvisioningService['Service'],
        private readonly options: PhaseRunnerOptions = {}
    ) {}

    start(): void {
        if (this.timer !== undefined) return
        const intervalMs = this.options.intervalMs ?? DEFAULT_INTERVAL_MS
        this.logger.log(
            `Phase runner started (intervalMs=${String(intervalMs)})`
        )
        this.timer = setInterval(() => void this.tick(), intervalMs)
        // Never hold the process open for the poller alone.
        this.timer.unref()
    }

    stop(): void {
        if (this.timer === undefined) return
        clearInterval(this.timer)
        this.timer = undefined
        this.logger.debug('Phase runner stopped')
    }

    /** WARN on a service's healthy→failed transition; summarise persistent failures at most every 30s. */
    private recordProbeFailure(
        service: string,
        status?: number,
        error?: string
    ): void {
        const now = Date.now()
        const cause =
            error ??
            (status === undefined ? 'unhealthy' : `HTTP ${String(status)}`)
        const firstAt = this.failingSince.get(service)
        if (firstAt === undefined) {
            this.failingSince.set(service, now)
            this.lastFailureLogAt.set(service, now)
            this.logger.warn(`Readiness probe failed for ${service}: ${cause}`)
            return
        }
        const lastLogAt = this.lastFailureLogAt.get(service) ?? firstAt
        if (now - lastLogAt >= PROBE_LOG_INTERVAL_MS) {
            this.lastFailureLogAt.set(service, now)
            this.logger.debug(
                `Readiness probe still failing for ${service} after ${String(now - firstAt)} ms: ${cause}`
            )
        }
    }

    /** INFO when a previously failing service answers again. */
    private recordProbeHealthy(service: string): void {
        const firstAt = this.failingSince.get(service)
        if (firstAt === undefined) return
        this.failingSince.delete(service)
        this.lastFailureLogAt.delete(service)
        this.logger.log(
            `Readiness probe recovered for ${service} after ${String(Date.now() - firstAt)} ms`
        )
    }

    private recordProbe(event: {
        readonly service: string
        readonly ok: boolean
        readonly status?: number
        readonly error?: string
    }): void {
        if (event.ok) this.recordProbeHealthy(event.service)
        else this.recordProbeFailure(event.service, event.status, event.error)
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
                this.options.timeoutMs,
                (event) => {
                    this.recordProbe(event)
                }
            )
            this.probeAttempts += 1
            const unhealthy = PROBED_SERVICES.filter(
                (service) => !healthy[service]
            )
            if (unhealthy.length > 0) {
                const key = unhealthy.join(',')
                const now = Date.now()
                if (
                    key !== this.lastUnhealthyKey ||
                    now - this.lastUnhealthySummaryAt >= PROBE_LOG_INTERVAL_MS
                ) {
                    this.lastUnhealthyKey = key
                    this.lastUnhealthySummaryAt = now
                    this.logger.log(
                        `Readiness probe summary: ${String(unhealthy.length)} service(s) unhealthy (${key}); probe ${String(this.probeAttempts)}; phase ${phase}`
                    )
                }
                return
            }
            this.lastUnhealthyKey = undefined
            this.lastUnhealthySummaryAt = 0

            const next = nextPhaseFromHealth({ phase, healthy })
            if (next === phase) return

            Effect.runSync(
                this.orchestrator.advance(next, 'every service is healthy')
            )
            this.logger.log(
                `Tier released: phase ${phase} -> ${next} after ${String(this.probeAttempts)} probe(s)`
            )
            this.probeAttempts = 0
            this.failingSince.clear()
            this.lastFailureLogAt.clear()
            this.stop()
        } finally {
            this.ticking = false
        }
    }
}
