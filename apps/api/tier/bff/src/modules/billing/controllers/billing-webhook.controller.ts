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

import { BillingWebhookService } from '../services/billing-webhook/billing-webhook.service'

import type { Request } from 'express'

/**
 * `POST /billing/webhooks/stripe`.
 *
 * ── WHY A PLAIN NEST ROUTE ──────────────────────────────────────────────────
 * The caller is Stripe, not a browser with a session: there is no oRPC context,
 * no actor and no tenant cookie. The route is public by design (the signature
 * is the authentication) and is deliberately not part of the dashboard
 * contract. The webhook service answers with a status the provider understands
 * (400/401/500/503), which this controller maps to an `HttpException`.
 *
 * ── WHY THE RAW BODY MATTERS ────────────────────────────────────────────────
 * Stripe signs the exact bytes it sent. The app runs with Nest's body parser
 * off and the shared HTTP edge installs its own parser, so the bytes must be
 * captured before that parser decodes them. `req.rawBody` is Nest's
 * `rawBody: true` hook; when the edge has not preserved the bytes the service
 * answers 400 and names the parser requirement instead of re-serializing
 * parsed JSON, which would never verify.
 */
@Controller()
export class BillingWebhookController {
    constructor(@Inject(EffectHost) private readonly host: EffectHostShape) {}

    @Post('billing/webhooks/stripe')
    @HttpCode(200)
    stripe(
        @Req() request: Request & { rawBody?: Buffer },
        @Headers('stripe-signature') signature: string | undefined
    ): Promise<Readonly<Record<string, unknown>>> {
        return this.host.runUnwrapped(
            Effect.gen(function* () {
                const webhooks = yield* BillingWebhookService
                const result = yield* webhooks.handle(
                    request.rawBody,
                    signature
                )
                if (result.status >= 400) {
                    return yield* Effect.fail(
                        new HttpException(result.body, result.status)
                    )
                }
                return result.body
            })
        )
    }
}
