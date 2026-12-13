/* eslint-disable deployer-effect/noNestExceptionFilter -- a provider webhook is outside the oRPC transport: the service returns a plain HTTP status and this controller maps it to HttpException. */
import {
    Controller,
    Headers,
    HttpCode,
    HttpException,
    Inject,
    Post,
    Req,
} from '@nestjs/common'
import { Effect } from 'effect'

import { EffectHost, type EffectHostShape } from '@deployer/nest-effect'

import { ChatopsService } from '../services/chatops.service'

import type { Request } from 'express'

/**
 * `POST /chatops/webhooks/{slack,discord,teams}` — plain Nest routes on purpose.
 *
 * ── WHY NOT oRPC ─────────────────────────────────────────────────────────────
 * Each provider signs the EXACT request bytes (Slack form or JSON, Discord
 * interaction JSON, Teams activity JSON with a Bearer JWT). The signature is
 * the authentication, exactly like the billing webhook: there is no session,
 * no oRPC context and nothing for an access declaration to declare. Choosing
 * the plain-controller shape keeps every verifier over `req.rawBody` and keeps
 * the access ledger from growing a fake "public" entry for a signed route.
 *
 * The raw bytes only exist when the shared edge retained them (signature
 * headers) — see the middleware snippet in the C09 report; without them the
 * service answers 400 naming the parser requirement, never a re-serialized body.
 */
@Controller()
export class ChatopsWebhookController {
    constructor(@Inject(EffectHost) private readonly host: EffectHostShape) {}

    @Post('chatops/webhooks/slack')
    @HttpCode(200)
    async slack(
        @Req() request: Request & { rawBody?: Buffer },
        @Headers('x-slack-signature') slackSignature: string | undefined,
        @Headers('x-slack-request-timestamp')
        slackTimestamp: string | undefined
    ): Promise<Readonly<Record<string, unknown>>> {
        const result = await this.host.runUnwrapped(
            Effect.gen(function* () {
                const chatops = yield* ChatopsService
                return yield* chatops.handleInbound('slack', request.rawBody, {
                    slackSignature,
                    slackTimestamp,
                })
            })
        )
        if (result.httpStatus >= 400) {
            throw new HttpException(result.body, result.httpStatus)
        }
        return result.body
    }

    @Post('chatops/webhooks/discord')
    @HttpCode(200)
    async discord(
        @Req() request: Request & { rawBody?: Buffer },
        @Headers('x-signature-ed25519') discordSignature: string | undefined,
        @Headers('x-signature-timestamp')
        discordTimestamp: string | undefined
    ): Promise<Readonly<Record<string, unknown>>> {
        const result = await this.host.runUnwrapped(
            Effect.gen(function* () {
                const chatops = yield* ChatopsService
                return yield* chatops.handleInbound(
                    'discord',
                    request.rawBody,
                    {
                        discordSignature,
                        discordTimestamp,
                    }
                )
            })
        )
        if (result.httpStatus >= 400) {
            throw new HttpException(result.body, result.httpStatus)
        }
        return result.body
    }

    @Post('chatops/webhooks/teams')
    @HttpCode(200)
    async teams(
        @Req() request: Request & { rawBody?: Buffer },
        @Headers('authorization') authorization: string | undefined
    ): Promise<Readonly<Record<string, unknown>>> {
        const result = await this.host.runUnwrapped(
            Effect.gen(function* () {
                const chatops = yield* ChatopsService
                return yield* chatops.handleInbound('teams', request.rawBody, {
                    authorization,
                })
            })
        )
        if (result.httpStatus >= 400) {
            throw new HttpException(result.body, result.httpStatus)
        }
        return result.body
    }
}
