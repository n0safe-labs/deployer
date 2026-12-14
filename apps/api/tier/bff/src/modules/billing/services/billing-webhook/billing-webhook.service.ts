import { Context, Effect, Result } from 'effect'

import {
    StripeProvider,
    type StripeEvent,
} from '../../providers/stripe.provider'
import { BillingAccountRepository } from '../../repositories/billing-account.repository'

import { BillingAccountService } from '../billing-account/billing-account.service'

/**
 * The Stripe webhook pipeline.
 *
 * ── WHY FAIL-CLOSED ─────────────────────────────────────────────────────────
 * A billing webhook changes what a tenant owes and whether a plan is active, so
 * every gate refuses the request rather than guessing:
 *
 *   503 no `STRIPE_WEBHOOK_SECRET` — the installation cannot verify anything;
 *   401 a missing/malformed/expired/wrong signature — not from Stripe;
 *   400 no raw body, or a signed body that is not a Stripe event;
 *   500 processing failed — the row is stored as `failed` so a replay can retry
 *       the same event instead of losing it.
 *
 * ── WHY THE ROW IS WRITTEN BEFORE THE HANDLER ───────────────────────────────
 * The unique `(provider, provider_event_id)` row is the idempotency claim. A
 * redelivery of a processed event answers `duplicate` without applying it
 * twice; a failed delivery is retried on the same row.
 */

const RAW_BODY_REQUIREMENT =
    'Stripe signs the raw request bytes, but this app did not preserve them. The shared HTTP edge must capture the raw body for /billing/webhooks/stripe (see apps/api/shared/src/core/modules/auth/middlewares/middlewares.ts); re-serialized JSON cannot be verified.'

export type BillingWebhookResult = {
    readonly status: number
    readonly body: Readonly<Record<string, unknown>>
}

function messageOf(error: unknown): string {
    if (error instanceof Error) return error.message
    if (typeof error === 'string') return error
    return 'The event handler failed.'
}

function isStripeEvent(value: unknown): value is StripeEvent {
    if (typeof value !== 'object' || value === null) return false
    const candidate = value as Readonly<Record<string, unknown>>
    const id = candidate.id
    const type = candidate.type
    const data = candidate.data
    if (typeof id !== 'string' || typeof type !== 'string') return false
    if (typeof data !== 'object' || data === null) return false
    const object = (data as Readonly<Record<string, unknown>>).object
    return typeof object === 'object' && object !== null
}

class BillingWebhookServiceImpl {
    handle(rawBody: Buffer | undefined, signature: string | undefined) {
        return Effect.gen({ self: this }, function* () {
            if (rawBody === undefined) {
                return {
                    status: 400,
                    body: { message: RAW_BODY_REQUIREMENT },
                }
            }
            const provider = yield* StripeProvider
            const verification = provider.verifyWebhook(rawBody, signature)
            if (!verification.ok) {
                return {
                    status: verification.status,
                    body: { message: verification.reason },
                }
            }

            let parsed: unknown
            try {
                parsed = JSON.parse(rawBody.toString('utf8'))
            } catch {
                return {
                    status: 400,
                    body: {
                        message: 'The verified webhook body is not valid JSON.',
                    },
                }
            }
            if (!isStripeEvent(parsed)) {
                return {
                    status: 400,
                    body: {
                        message:
                            'The verified webhook body is not a Stripe event.',
                    },
                }
            }
            const event = parsed

            const repository = yield* BillingAccountRepository
            const recorded = yield* repository.insertWebhookEvent({
                provider: 'stripe',
                providerEventId: event.id,
                eventType: event.type,
                payload: {
                    id: event.id,
                    type: event.type,
                    data: { object: event.data.object },
                },
            })
            if (!recorded.inserted) {
                if (
                    recorded.row.status === 'processed' ||
                    recorded.row.status === 'ignored'
                ) {
                    return {
                        status: 200,
                        body: {
                            received: true,
                            duplicate: true,
                            status: recorded.row.status,
                            event: event.type,
                        },
                    }
                }
                // `received` is a row whose handler never finished (a crash);
                // `failed` is a recorded failure. Both are retried here.
            }

            const accounts = yield* BillingAccountService
            const dispatched = yield* Effect.result(
                accounts.handleStripeEvent(event)
            )
            if (Result.isFailure(dispatched)) {
                const reason = messageOf(dispatched.failure)
                yield* repository.markWebhookEvent(
                    recorded.row.id,
                    'failed',
                    reason
                )
                return {
                    status: 500,
                    body: {
                        message:
                            'The Stripe event could not be processed; it is recorded for retry.',
                        recorded: true,
                        event: event.type,
                    },
                }
            }
            const outcome = dispatched.success
            yield* repository.markWebhookEvent(
                recorded.row.id,
                outcome.outcome === 'processed' ? 'processed' : 'ignored',
                null
            )
            return {
                status: 200,
                body: {
                    received: true,
                    event: event.type,
                    outcome: outcome.outcome,
                    detail: outcome.detail,
                },
            }
        }).pipe(
            Effect.matchEffect({
                onFailure: (error) =>
                    Effect.succeed({
                        status: 500,
                        body: {
                            message:
                                'The Stripe event could not be stored; nothing was applied.',
                            reason: messageOf(error),
                        },
                    }),
                onSuccess: (value) => Effect.succeed(value),
            })
        )
    }
}

export type BillingWebhookServiceShape = BillingWebhookServiceImpl

export class BillingWebhookService extends Context.Service<
    BillingWebhookService,
    BillingWebhookServiceShape
>()('bff/BillingWebhookService') {
    static readonly live = BillingWebhookServiceImpl
}
