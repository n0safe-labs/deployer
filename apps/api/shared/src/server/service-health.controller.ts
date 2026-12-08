import { Controller, Get, Inject, Optional, Res } from '@nestjs/common'

import {
    SERVICE_DRAIN,
    SERVICE_READINESS,
    type ServiceDrainPort,
    type ServiceReadinessPort,
} from './service-health.ports'

import type { Response } from 'express'

/**
 * The `/health` probes: liveness never consults a dependency, readiness reads the
 * port someone else bound. Both routes are intentionally unauthenticated.
 */
@Controller('health')
// ── THE PROBES MUST NOT REQUIRE A SESSION ────────────────────────────────────
// There is NO global guard (`AuthModule` installs none): a plain controller route requires
// nothing, and these routes must stay that way. An orchestrator's probe has no session and
// must not be given one — a probe that answered 401 made docker mark the container
// unhealthy (`CMD-SHELL wget --spider http://127.0.0.1:3101/health/ready`), `bff` gates on
// those containers, and the whole stack stayed down. Never add an auth requirement here.
export class ServiceHealthController {
    constructor(
        @Optional()
        @Inject(SERVICE_READINESS)
        private readonly readiness: ServiceReadinessPort | null,
        @Optional()
        @Inject(SERVICE_DRAIN)
        private readonly drain: ServiceDrainPort | null = null
    ) {}

    /**
     * LIVENESS. Never consults a dependency.
     *
     * A liveness probe that fails when a dependency is down makes an orchestrator
     * restart a healthy process in a loop — and buries the real fault behind a
     * restart storm. If this process can answer, it is alive.
     */
    @Get()
    liveness(@Res() res: Response): void {
        res.status(200).json({ status: 'ok', uptime: process.uptime() })
    }

    /**
     * READINESS. The gate a compose/swarm healthcheck should target.
     *
     * Returns 503 while the service cannot serve, from whatever bound the port
     * (preflight at boot, or the health registry). Reads a CACHED verdict rather
     * than doing I/O: this endpoint is polled forever, and running the probes per
     * request is what the platform already got wrong once.
     */
    @Get('ready')
    async ready(@Res() res: Response): Promise<void> {
        // ── DRAINING IS ITS OWN ANSWER ────────────────────────────────────────
        // A process that is finishing the work it already accepted is not "ready" (no new call should start here) and
        // is not "not-ready" either (it is not waiting for a dependency): the orchestrator and the operator need to
        // tell those apart, so the body names the phase and the status is 503 for both.
        if (this.drain?.draining === true) {
            res.status(503).json({ status: 'draining' })
            return
        }
        // ── WHY THIS FALLBACK IS `true`, AND WHY IT IS NO LONGER A LIE ───────
        // `?? true` only applies when nothing bound `SERVICE_READINESS` — i.e. an
        // app that declared no dependencies, so there is nothing to prove.
        //
        // It used to be a lie in practice, because `PreflightModule` was NOT global
        // and this module never imported it: the token resolved to `null` even in
        // apps that DID declare dependencies, and the fallback reported "ready"
        // while preflight was still retrying (`/health/ready` answered 200 with
        // 317 failed attempts logged). `PreflightModule` is now `global: true`, so
        // the binding always reaches this controller and the verdict is the real
        // one. Keep the fallback for the genuinely dependency-free case.
        const ready = await Promise.resolve(
            this.readiness?.isReady() ?? true
        ).catch(() => false)
        if (ready) {
            res.status(200).json({ status: 'ready' })
            return
        }
        const detail = await Promise.resolve(
            this.readiness?.detail?.() ?? null
        ).catch(() => null)
        res.status(503).json({
            status: 'not-ready',
            ...(detail === null ? {} : { detail }),
        })
    }
}
