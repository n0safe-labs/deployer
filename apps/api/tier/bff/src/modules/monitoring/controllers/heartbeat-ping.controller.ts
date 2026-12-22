/* eslint-disable deployer-effect/noNestExceptionFilter -- the public ping route is outside the oRPC transport: the service returns a plain HTTP status/body and this controller maps it to HttpException. */
import {
    Controller,
    Get,
    Header,
    HttpCode,
    HttpException,
    Inject,
    Param,
    Post,
    Req,
} from '@nestjs/common'
import { Effect } from 'effect'

import { EffectHost, type EffectHostShape } from '@deployer/nest-effect'

import {
    HEARTBEAT_PING_UNAVAILABLE_BODY,
    HEARTBEAT_PING_UNAVAILABLE_STATUS,
    HeartbeatMonitorService,
    type HeartbeatPingHttpResult,
} from '../services/heartbeat-monitor.service'

import type { Request } from 'express'

function headerValue(value: string | string[] | undefined): string | null {
    if (value === undefined) return null
    if (Array.isArray(value)) return value[0] ?? null
    return value
}

function sourceOf(request: Request): string | null {
    if (typeof request.ip === 'string' && request.ip.length > 0) {
        return request.ip
    }
    const remote = request.socket.remoteAddress
    return typeof remote === 'string' && remote.length > 0 ? remote : null
}

/**
 * Public heartbeat ping endpoint: `POST /monitors/heartbeat/:token` and the
 * `GET` convenience route.
 *
 * ── WHY THIS IS A PLAIN NEST CONTROLLER ─────────────────────────────────────
 * The bearer ping token is the credential; there is no session and the route
 * is called by cron jobs, sidecars and external uptime probes. Mirroring the
 * ChatOps webhook controller keeps it outside the oRPC access ledger (the
 * access audit ignores non-`@Implement` methods) and avoids pretending a
 * public oRPC procedure exists. The token is never logged.
 *
 * Invalid, unknown, deleted, paused and revoked tokens all receive the same
 * generic 404 JSON shape; a storage failure receives a typed 503 shape; the
 * persisted per-monitor throttle answers a generic 429 shape. No `@Body`
 * parameter is read: the request body is ignored, and source/user agent are
 * bounded and redacted before persistence.
 */
@Controller()
export class HeartbeatPingController {
    constructor(@Inject(EffectHost) private readonly host: EffectHostShape) {}

    private async handle(
        token: string,
        request: Request
    ): Promise<Readonly<Record<string, unknown>>> {
        let result: HeartbeatPingHttpResult
        try {
            result = await this.host.runUnwrapped(
                Effect.gen(function* () {
                    const monitors = yield* HeartbeatMonitorService
                    return yield* monitors.ping({
                        token,
                        source: sourceOf(request),
                        userAgent: headerValue(request.headers['user-agent']),
                    })
                })
            )
        } catch {
            result = {
                httpStatus: HEARTBEAT_PING_UNAVAILABLE_STATUS,
                body: HEARTBEAT_PING_UNAVAILABLE_BODY,
            }
        }
        if (result.httpStatus >= 400) {
            throw new HttpException(result.body, result.httpStatus)
        }
        return result.body
    }

    @Post('monitors/heartbeat/:token')
    @HttpCode(200)
    @Header('Cache-Control', 'no-store')
    ping(
        @Param('token') token: string,
        @Req() request: Request
    ): Promise<Readonly<Record<string, unknown>>> {
        return this.handle(token, request)
    }

    @Get('monitors/heartbeat/:token')
    @Header('Cache-Control', 'no-store')
    pingGet(
        @Param('token') token: string,
        @Req() request: Request
    ): Promise<Readonly<Record<string, unknown>>> {
        return this.handle(token, request)
    }
}
