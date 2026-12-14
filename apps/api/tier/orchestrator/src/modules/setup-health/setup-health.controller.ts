import { Controller, Get, HttpCode, Inject, Res } from '@nestjs/common'
import { HealthCheckService } from '@nestjs/terminus'

import {
    SetupPhase,
    type SetupPhaseShape,
} from './setup-phase/setup-phase.service'
import {
    SetupReadinessIndicator,
    type SetupReadinessIndicatorShape,
} from './setup-readiness/setup-readiness.indicator'

import type { Response } from 'express'

/**
 * The setup app's health surface.
 *
 * Two endpoints with deliberately different audiences:
 *
 *  - `GET /setup/health` — the COMPOSE GATE. Binary, real status codes. 200 only
 *    once the handover is complete, so `bff`/`web-dev` gate on it and the
 *    dashboard can never start on a half-built platform.
 *  - `GET /setup/phase` — the orchestration view. Always 200, carries the phase,
 *    whether the API is up/ready, and the detail string. Kept out of the health
 *    endpoint so the gate never has to interpret nuance. It is deliberately NOT
 *    `/setup/state`: the wizard's `getState` owns that path, and registering both
 *    made a fresh node look configured.
 *
 * Neither is authenticated: the setup app is pre-auth by definition (there is no
 * user database yet). Neither exposes secrets — only phase names and booleans.
 */
@Controller('setup')
export class SetupHealthController {
    constructor(
        private readonly health: HealthCheckService,
        @Inject(SetupReadinessIndicator)
        private readonly indicator: SetupReadinessIndicatorShape,
        @Inject(SetupPhase) private readonly phases: SetupPhaseShape
    ) {}

    /**
     * The compose gate.
     *
     * Uses `@Res()` directly rather than throwing so the Terminus verdict is
     * translated explicitly: Terminus signals "down" by throwing
     * `ServiceUnavailableException`, and letting that propagate would make a
     * normal not-ready state look like a crash in the logs.
     */
    @Get('health')
    async healthCheck(@Res() res: Response): Promise<void> {
        try {
            const result = await this.health.check([
                () => Promise.resolve(this.indicator.check()),
            ])
            res.status(200).json(result)
        } catch (error: unknown) {
            const response = (
                error as { getResponse?: () => unknown }
            ).getResponse?.()
            res.status(503).json(
                response ?? {
                    status: 'error',
                    error: {
                        setup: {
                            status: 'down',
                            reason: 'readiness probe failed',
                        },
                    },
                }
            )
        }
    }

    /**
     * The wizard's read model. Always 200 — "not ready yet" is data here, not an
     * error, which keeps the browser console clean while setup runs.
     */
    @Get('phase')
    @HttpCode(200)
    state() {
        return this.phases.current()
    }
}
