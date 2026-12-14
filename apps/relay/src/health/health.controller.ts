import { Controller, Get, Res } from '@nestjs/common'

import { RELAY_VERSION } from '../config/relay-config'
import { TunnelGateway } from '../tunnel/gateway/tunnel.gateway'

import type { Response } from 'express'

/** Liveness and readiness. No session data and no credentials. */
@Controller()
export class HealthController {
    constructor(private readonly tunnel: TunnelGateway) {}

    @Get('healthz')
    healthz(): { status: 'ok'; version: string; uptimeSeconds: number } {
        return {
            status: 'ok',
            version: RELAY_VERSION,
            uptimeSeconds: Math.floor(process.uptime()),
        }
    }

    @Get('readyz')
    readyz(@Res() response: Response): void {
        if (this.tunnel.isDraining()) {
            response.status(503).json({
                status: 'draining',
                version: RELAY_VERSION,
            })
            return
        }
        response.json({ status: 'ready', version: RELAY_VERSION })
    }
}
