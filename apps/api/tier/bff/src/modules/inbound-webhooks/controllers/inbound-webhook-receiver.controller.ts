import {
    Controller,
    HttpCode,
    Inject,
    Param,
    Post,
    Req,
    Res,
} from '@nestjs/common'
import { Effect } from 'effect'

import { EffectHost, type EffectHostShape } from '@deployer/nest-effect'

import { InboundWebhooksService } from '../services/inbound-webhooks.service'

import type { Request, Response } from 'express'

/**
 * `POST /inbound-webhooks/:endpointId` — plain Nest route on purpose.
 *
 * The endpoint id + shared HMAC/bearer secret is the credential; there is no
 * session and no oRPC context. The path deliberately avoids `/webhooks/*`
 * because the gateway's legacy webhook proxy forwards every `/webhooks/*` POST
 * to the fleet before body parsing. The exact request bytes come from
 * `req.rawBody`; the shared `SkipBodyParsingMiddleware` must retain them for
 * `/inbound-webhooks/*` (integration snippet in the H10 report).
 */
@Controller()
export class InboundWebhookReceiverController {
    constructor(@Inject(EffectHost) private readonly host: EffectHostShape) {}

    @Post('inbound-webhooks/:endpointId')
    @HttpCode(200)
    async receive(
        @Param('endpointId') endpointId: string,
        @Req() request: Request & { rawBody?: Buffer },
        @Res({ passthrough: true }) response: Response
    ): Promise<Readonly<Record<string, unknown>>> {
        const result = await this.host.runUnwrapped(
            Effect.gen(function* () {
                const service = yield* InboundWebhooksService
                return yield* service.handleInbound({
                    endpointId,
                    rawBody: request.rawBody,
                    headers: request.headers,
                    sourceIp: request.ip,
                })
            })
        )
        response.status(result.httpStatus)
        return result.body
    }
}
