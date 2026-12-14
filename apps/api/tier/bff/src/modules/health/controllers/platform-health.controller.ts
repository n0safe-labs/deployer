import { Controller, Get, Inject, Res } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { bffContract } from '@deployer/bff-contracts'
import type { PlatformStatus } from '@deployer/bff-contracts/modules/health'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import {
    PlatformHealthService,
    toPlatformStatus,
    type PlatformHealthServiceShape,
} from '../services/platform-health.service'

import type { Response } from 'express'

/**
 * The authenticated platform roll-up.
 *
 * The full view (`services` with URLs/latency/reasons, `ingress`, `engine`,
 * `mode`, `artifacts`) names the deployment's shape, so it requires a
 * session: an anonymous caller gets only the public status on
 * `GET /health/status` (see `PlatformStatusController`). `deployer health`
 * with its credential keeps reading this roll-up; without one it must use
 * the public status and never exits 6 for the anonymous shape.
 */
@Controller()
export class PlatformHealthController {
    @Implement(bffContract.platform.health)
    health() {
        return procedure(bffContract.platform.health)
            .use(requireAuth())
            .use(
                // `accessSelf` cannot type-check here: it is typed against a
                // required input object, and `platform.health` declares an
                // optional one. `accessDelegated` is the closest existing
                // helper for an optional-input own-record read (the settings
                // account precedent); `requireAuth()` above is the gate.
                accessDelegated(
                    'any signed-in operator may read the roll-up; the record is their own'
                )
            )
            .effect(function* () {
                const health = yield* PlatformHealthService
                return yield* health.getHealth()
            })
    }
}

/**
 * The plain HTTP probe the orchestrator, Compose and uptime monitors dial.
 *
 * On the BFF's own port (not under the contract namespace) for the same reason
 * the services expose `/health/ready`: a probe must answer even if the contract
 * modules failed to mount.
 *
 * Every route here returns the SAME public status shape — `status`,
 * `version`, `commit`, `checkedAt` — never the full roll-up. An uptime probe
 * has no session; this answer carries only liveness and build identity.
 */
@Controller('health')
export class PlatformHealthProbeController {
    constructor(
        @Inject(PlatformHealthService)
        private readonly health: PlatformHealthServiceShape
    ) {}

    private async publicStatus(): Promise<PlatformStatus> {
        const view = await Effect.runPromise(this.health.getHealth())
        return toPlatformStatus(view)
    }

    /** Always 200 while the process answers; the body is the public status. */
    @Get('platform')
    async platform(): Promise<PlatformStatus> {
        return this.publicStatus()
    }

    /** The public status for uptime probes: 200 while the process answers. */
    @Get('status')
    async status(): Promise<PlatformStatus> {
        return this.publicStatus()
    }

    /**
     * The gate setup waits on: 200 only when every required service is ready,
     * otherwise 503. Either way the body is the public status shape — a poll
     * loop reads a status code; it should not have to re-implement the verdict,
     * and it never receives the roll-up.
     */
    @Get('platform/ready')
    async ready(
        @Res({ passthrough: true }) response: Response
    ): Promise<PlatformStatus> {
        const status = await this.publicStatus()
        if (status.status !== 'healthy') {
            response.status(503)
        }
        return status
    }
}
