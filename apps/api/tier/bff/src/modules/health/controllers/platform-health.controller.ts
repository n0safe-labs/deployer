import { Controller, Get, Inject, Res } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { bffContract } from '@deployer/bff-contracts'
import type { PlatformHealthView } from '@deployer/bff-contracts'
import { accessPublic, procedure } from '@deployer/nest-effect'

import { publicAccess } from '@/core/modules/auth/orpc/middlewares/middlewares'

import {
    PlatformHealthService,
    type PlatformHealthServiceShape,
} from '../services/platform-health.service'

import type { Response } from 'express'

/**
 * The public platform roll-up.
 *
 * A readiness endpoint that requires a session always fails, because Compose
 * healthchecks and the ingress have no cookie to present. Nothing here may call
 * `requireAuth()`: `deployer health` therefore never exits 6, only 0/4/5.
 */
@Controller()
export class PlatformHealthController {
    @Implement(bffContract.platform.health)
    health() {
        return procedure(bffContract.platform.health)
            .use(publicAccess())
            .use(
                accessPublic(
                    'a platform readiness probe has no session: Compose healthchecks, the ingress and the setup handover call it'
                )
            )
            .effect(function* () {
                const health = yield* PlatformHealthService
                return yield* health.getHealth()
            })
    }
}

/**
 * The plain HTTP probe the orchestrator and Compose dial.
 *
 * On the BFF's own port (not under the contract namespace) for the same reason
 * the services expose `/health/ready`: a probe must answer even if the contract
 * modules failed to mount.
 */
@Controller('health')
export class PlatformHealthProbeController {
    constructor(
        @Inject(PlatformHealthService)
        private readonly health: PlatformHealthServiceShape
    ) {}

    /** Always 200 while the process answers; the body describes what is down. */
    @Get('platform')
    async platform(): Promise<PlatformHealthView> {
        return Effect.runPromise(this.health.getHealth())
    }

    /**
     * The gate setup waits on: 200 only when every required service is ready.
     * A poll loop reads a status code; it should not have to re-implement the verdict.
     */
    @Get('platform/ready')
    async ready(
        @Res({ passthrough: true }) response: Response
    ): Promise<
        PlatformHealthView | { message: string; platform: PlatformHealthView }
    > {
        const health = await Effect.runPromise(this.health.getHealth())
        if (health.state !== 'healthy') {
            response.status(503)
            return {
                message: 'The platform tier is not ready',
                platform: health,
            }
        }
        return health
    }
}
