import { Controller, Get, Inject, Param, Req, Res } from '@nestjs/common'
import { Effect } from 'effect'

import { EffectHost, type EffectHostShape } from '@deployer/nest-effect'

import {
    HTTP01_CHALLENGE_PATH_PREFIX,
    Http01ChallengeHandlerPort,
} from './acme-http01.ports'

import type { Request, Response } from 'express'

/**
 * Public ACME HTTP-01 challenge endpoint:
 * `GET /.well-known/acme-challenge/<token>`.
 *
 * The route is outside the oRPC access ledger (no session; the CA dials it
 * unauthenticated). It delegates to `Http01ChallengeHandlerPort`, which serves
 * the exact keyAuthorization only for an active, unexpired token matching the
 * request host; every other case is a generic 404 with no token echoed.
 */
@Controller()
export class AcmeHttp01ChallengeController {
    constructor(@Inject(EffectHost) private readonly host: EffectHostShape) {}

    @Get(`${HTTP01_CHALLENGE_PATH_PREFIX}:token`)
    async serve(
        @Param('token') token: string,
        @Req() request: Request,
        @Res() response: Response
    ): Promise<void> {
        const hostHeader =
            typeof request.headers.host === 'string'
                ? request.headers.host
                : request.hostname
        let result: {
            readonly status: 200 | 404 | 503
            readonly body: string
            readonly headers: Readonly<Record<string, string>>
        }
        try {
            const handled = await this.host.runUnwrapped(
                Effect.gen(function* () {
                    const handler = yield* Http01ChallengeHandlerPort
                    return yield* handler.handle({
                        token,
                        hostname: hostHeader,
                        now: new Date(),
                    })
                })
            )
            result = handled
        } catch {
            result = {
                status: 503,
                body: '',
                headers: {
                    'cache-control': 'no-store',
                    'content-type': 'text/plain; charset=utf-8',
                    'x-content-type-options': 'nosniff',
                },
            }
        }
        response.status(result.status)
        for (const [name, value] of Object.entries(result.headers)) {
            response.setHeader(name, value)
        }
        response.send(result.body)
    }
}
