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

import { RuntimeAppWebhooksService } from './runtime-app.webhooks.service'

import type { PublicInboundDeliveryResult } from './runtime-app.webhooks.service'
import type { Request, Response } from 'express'

/**
 * `POST /app-webhooks/inbound/:token` — plain Nest public receiver.
 *
 * The public token in the URL is the credential; there is no session, no oRPC
 * context and no delegated access middleware on this raw route. HMAC
 * verification needs the exact request bytes, so `request.rawBody` is used
 * when present (raw-body capture middleware in the integration snippet);
 * otherwise a Buffer/string body is accepted. Parsed JSON objects are not
 * forwarded because the raw signed bytes are gone.
 */
@Controller()
export class RuntimeAppWebhookPublicController {
    constructor(@Inject(EffectHost) private readonly host: EffectHostShape) {}

    @Post('app-webhooks/inbound/:token')
    @HttpCode(202)
    async receive(
        @Param('token') token: string,
        @Req() request: Request & { rawBody?: Buffer | string },
        @Res({ passthrough: true }) response: Response
    ): Promise<Readonly<Record<string, unknown>>> {
        const rawBody = rawBodyOf(request)
        const outcome: PublicInboundDeliveryResult =
            await this.host.runUnwrapped(
                Effect.gen(function* () {
                    const service = yield* RuntimeAppWebhooksService
                    return yield* service
                        .handlePublicDelivery({
                            token,
                            rawBody,
                            headers: request.headers,
                            sourceIp: request.ip ?? null,
                        })
                        .pipe(
                            Effect.match({
                                onSuccess: (result) => result,
                                onFailure: () => ({
                                    httpStatus: 503,
                                    body: {
                                        accepted: false,
                                        status: 'refused',
                                        error: {
                                            code: 'UNAVAILABLE',
                                            reason: 'webhook_store_unavailable',
                                            message:
                                                'Webhook service is unavailable',
                                        },
                                    },
                                }),
                            })
                        )
                })
            )
        response.status(outcome.httpStatus)
        if (outcome.headers !== undefined) {
            for (const [name, value] of Object.entries(outcome.headers)) {
                response.setHeader(name, value)
            }
        }
        return outcome.body
    }
}

function rawBodyOf(
    request: Request & { rawBody?: Buffer | string }
): Buffer | string | undefined {
    const raw = request.rawBody
    if (Buffer.isBuffer(raw)) return raw
    if (typeof raw === 'string') return raw
    const body: unknown = request.body
    if (Buffer.isBuffer(body)) return body
    if (typeof body === 'string') return body
    return undefined
}
