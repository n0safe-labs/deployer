import { createHmac, timingSafeEqual } from 'node:crypto'

import { Context, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import type { BillingProviderStatus } from '@deployer/bff-contracts/modules/billing'

import {
    BillingDependencyMissingError,
    BillingProviderError,
} from '../billing.errors'

/**
 * Stripe, without the SDK.
 *
 * ── WHY RAW FORM-ENCODED+FETCH ──────────────────────────────────────────────
 * The module needs four calls and one HMAC. An SDK would add a dependency, its
 * own retry semantics and its own version of the API; the four endpoints below
 * are the stable part of Stripe's surface, and `fetch` + `node:crypto` keep the
 * money path inspectable. Secrets are read AT CALL TIME so a test (or an
 * operator rotating a key) does not need a process restart.
 *
 * ── WHY NOTHING CARD-SHAPED EVER LEAVES THIS FILE ───────────────────────────
 * Checkout is hosted: the browser sends the card to Stripe, never to us. The
 * payment-method event handler stores only the pm_ id, brand, last4 and expiry;
 * there is no field in this module for a PAN or a CVC, by design.
 */

export type StripeEvent = {
    readonly id: string
    readonly type: string
    readonly data: {
        readonly object: Readonly<Record<string, unknown>>
    }
}

export type StripeCheckoutInput = {
    readonly planId: string
    readonly planName: string
    readonly currency: string
    readonly amountMinor: number
    readonly interval: 'month' | 'year'
    readonly successUrl: string
    readonly cancelUrl: string
    readonly idempotencyKey: string
    readonly customerId: string | null
    readonly customerEmail: string | null
    readonly organizationId: string
    readonly billingAccountId: string
}

/**
 * A plan/seat change on a LIVE provider subscription (D07 self-serve).
 * `amountMinor` is the stored per-seat price of the target plan; Stripe
 * prorates the subscription itself (`proration_behavior=always_invoice`),
 * and the local preview figure is the operator-facing estimate recorded in
 * the plan-change ledger.
 */
export type StripeSubscriptionChangeInput = {
    readonly providerSubscriptionId: string
    readonly planId: string
    readonly planName: string
    readonly currency: string
    readonly amountMinor: number
    readonly interval: 'month' | 'year'
    readonly quantity: number
    readonly organizationId: string
    readonly billingAccountId: string
}

export type StripeCheckoutSession = {
    readonly providerSessionId: string
    readonly url: string
    readonly amountMinor: number
    readonly currency: string
    readonly expiresAt: Date | null
}

/**
 * The outcome of verifying a `stripe-signature` header.
 *
 * 503 means the installation has no webhook secret; 401 means the delivery is
 * not from Stripe (or is stale). The webhook service maps both to the response
 * without ever applying the payload.
 */
export type StripeVerification =
    | { readonly ok: true }
    | {
          readonly ok: false
          readonly status: 400 | 401 | 503
          readonly reason: string
      }

export type StripeProviderShape = {
    readonly status: () => BillingProviderStatus
    readonly verifyWebhook: (
        rawBody: Buffer,
        header: string | undefined
    ) => StripeVerification
    readonly createCheckoutSession: (
        input: StripeCheckoutInput
    ) => Effect.Effect<
        StripeCheckoutSession,
        BillingDependencyMissingError | BillingProviderError
    >
    readonly cancelSubscription: (
        providerSubscriptionId: string
    ) => Effect.Effect<
        void,
        BillingDependencyMissingError | BillingProviderError
    >
    readonly changeSubscription: (
        input: StripeSubscriptionChangeInput
    ) => Effect.Effect<
        void,
        BillingDependencyMissingError | BillingProviderError
    >
    readonly payInvoice: (
        providerInvoiceId: string
    ) => Effect.Effect<
        void,
        BillingDependencyMissingError | BillingProviderError
    >
}

const DEFAULT_API_BASE = 'https://api.stripe.com'
const WEBHOOK_TOLERANCE_SECONDS = 300
const ERROR_DETAIL_LIMIT = 280

function apiBase(): string {
    const configured = process.env.STRIPE_API_BASE
    return configured === undefined || configured === ''
        ? DEFAULT_API_BASE
        : configured.replace(/\/+$/, '')
}

function missingKey(): BillingDependencyMissingError {
    return new BillingDependencyMissingError({
        dependency: 'STRIPE_SECRET_KEY',
        reason: 'Stripe is not configured: STRIPE_SECRET_KEY is not set.',
    })
}

function boundedDetail(detail: string): string {
    return detail.length <= ERROR_DETAIL_LIMIT
        ? detail
        : `${detail.slice(0, ERROR_DETAIL_LIMIT)}…`
}

function providerError(
    operation: string,
    detail: string
): BillingProviderError {
    return new BillingProviderError({
        operation,
        detail: boundedDetail(detail),
    })
}

function stringField(
    source: Readonly<Record<string, unknown>>,
    key: string
): string | null {
    const value = source[key]
    return typeof value === 'string' && value !== '' ? value : null
}

function objectField(
    source: Readonly<Record<string, unknown>>,
    key: string
): Readonly<Record<string, unknown>> | null {
    const value = source[key]
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Readonly<Record<string, unknown>>)
        : null
}

function numberField(
    source: Readonly<Record<string, unknown>>,
    key: string
): number | null {
    const value = source[key]
    return typeof value === 'number' && Number.isFinite(value) ? value : null
}

class StripeProviderImpl implements StripeProviderShape {
    status(): BillingProviderStatus {
        const keyConfigured =
            process.env.STRIPE_SECRET_KEY !== undefined &&
            process.env.STRIPE_SECRET_KEY !== ''
        const webhookConfigured =
            process.env.STRIPE_WEBHOOK_SECRET !== undefined &&
            process.env.STRIPE_WEBHOOK_SECRET !== ''
        if (!keyConfigured) {
            return {
                provider: 'stripe',
                configured: false,
                reason: 'STRIPE_SECRET_KEY is not set; the manual/offline path applies unless an operator configures it.',
            }
        }
        if (!webhookConfigured) {
            return {
                provider: 'stripe',
                configured: true,
                reason: 'The Stripe API is configured, but webhook signing is NOT configured: STRIPE_WEBHOOK_SECRET is unset, so provider deliveries will be refused until it is set.',
            }
        }
        return {
            provider: 'stripe',
            configured: true,
            reason: 'The Stripe API and webhook signing are configured.',
        }
    }

    /**
     * Stripe's scheme: `t=<unix seconds>,v1=<hex>[,v1=<hex>…]`, signed over
     * `${t}.` + the exact request bytes. The comparison is timing-safe and the
     * timestamp must be within five minutes, so a captured delivery cannot be
     * replayed forever.
     */
    verifyWebhook(
        rawBody: Buffer,
        header: string | undefined
    ): StripeVerification {
        const secret = process.env.STRIPE_WEBHOOK_SECRET
        if (secret === undefined || secret === '') {
            return {
                ok: false,
                status: 503,
                reason: 'Stripe webhooks are not configured: STRIPE_WEBHOOK_SECRET is not set.',
            }
        }
        if (header === undefined || header === '') {
            return {
                ok: false,
                status: 401,
                reason: 'The stripe-signature header is missing.',
            }
        }

        let timestamp: number | null = null
        const signatures: string[] = []
        for (const part of header.split(',')) {
            const separator = part.indexOf('=')
            if (separator === -1) continue
            const name = part.slice(0, separator).trim()
            const value = part.slice(separator + 1).trim()
            if (name === 't') {
                const parsed = Number(value)
                timestamp = Number.isInteger(parsed) ? parsed : null
            } else if (name === 'v1' && value !== '') {
                signatures.push(value)
            }
        }

        if (timestamp === null || signatures.length === 0) {
            return {
                ok: false,
                status: 401,
                reason: 'The stripe-signature header is malformed.',
            }
        }
        if (
            Math.abs(Math.floor(Date.now() / 1000) - timestamp) >
            WEBHOOK_TOLERANCE_SECONDS
        ) {
            return {
                ok: false,
                status: 401,
                reason: 'The Stripe webhook timestamp is outside the five-minute tolerance.',
            }
        }

        const expected = createHmac('sha256', secret)
            .update(`${String(timestamp)}.`)
            .update(rawBody)
            .digest()
        const valid = signatures.some((signature) => {
            const candidate = Buffer.from(signature, 'hex')
            return (
                candidate.length === expected.length &&
                timingSafeEqual(candidate, expected)
            )
        })
        if (!valid) {
            return {
                ok: false,
                status: 401,
                reason: 'The Stripe webhook signature does not match the request body.',
            }
        }
        return { ok: true }
    }

    private async request(
        method: 'POST' | 'DELETE',
        path: string,
        form: URLSearchParams,
        idempotencyKey?: string
    ): Promise<Readonly<Record<string, unknown>>> {
        const key = process.env.STRIPE_SECRET_KEY
        if (key === undefined || key === '') throw missingKey()
        const headers: Record<string, string> = {
            authorization: `Bearer ${key}`,
            'content-type': 'application/x-www-form-urlencoded',
        }
        if (idempotencyKey !== undefined) {
            headers['idempotency-key'] = idempotencyKey
        }
        const answer = await fetch(`${apiBase()}${path}`, {
            method,
            headers,
            body: form.toString(),
        })
        const text = await answer.text()
        let payload: Readonly<Record<string, unknown>> = {}
        if (text !== '') {
            try {
                const parsed: unknown = JSON.parse(text)
                if (typeof parsed === 'object' && parsed !== null) {
                    payload = parsed as Readonly<Record<string, unknown>>
                }
            } catch {
                payload = {}
            }
        }
        if (!answer.ok) {
            const error = objectField(payload, 'error')
            const message =
                error === null
                    ? `Stripe answered ${String(answer.status)}.`
                    : (stringField(error, 'message') ??
                      `Stripe answered ${String(answer.status)}.`)
            throw providerError(path, message)
        }
        return payload
    }

    createCheckoutSession(
        input: StripeCheckoutInput
    ): Effect.Effect<
        StripeCheckoutSession,
        BillingDependencyMissingError | BillingProviderError
    > {
        return Effect.gen({ self: this }, function* () {
            const form = new URLSearchParams()
            form.set('mode', 'subscription')
            form.set('line_items[0][price_data][currency]', input.currency)
            form.set(
                'line_items[0][price_data][unit_amount]',
                String(input.amountMinor)
            )
            form.set(
                'line_items[0][price_data][recurring][interval]',
                input.interval
            )
            form.set(
                'line_items[0][price_data][product_data][name]',
                input.planName
            )
            form.set('line_items[0][quantity]', '1')
            form.set('success_url', input.successUrl)
            form.set('cancel_url', input.cancelUrl)
            form.set('client_reference_id', input.billingAccountId)
            form.set('metadata[billing_account_id]', input.billingAccountId)
            form.set('metadata[plan_id]', input.planId)
            form.set('metadata[organization_id]', input.organizationId)
            if (input.customerId !== null) {
                form.set('customer', input.customerId)
            } else if (input.customerEmail !== null) {
                form.set('customer_email', input.customerEmail)
            }

            const payload = yield* fromAbortable(
                () =>
                    this.request(
                        'POST',
                        '/v1/checkout/sessions',
                        form,
                        input.idempotencyKey
                    ),
                (error) =>
                    error instanceof BillingDependencyMissingError ||
                    error instanceof BillingProviderError
                        ? error
                        : providerError(
                              'create a checkout session',
                              error instanceof Error ? error.message : 'Unknown'
                          )
            )
            const id = stringField(payload, 'id')
            const url = stringField(payload, 'url')
            if (id === null || url === null) {
                return yield* providerError(
                    'create a checkout session',
                    'Stripe returned no session id or hosted URL.'
                )
            }
            const expiresAt = numberField(payload, 'expires_at')
            return {
                providerSessionId: id,
                url,
                amountMinor:
                    numberField(payload, 'amount_total') ?? input.amountMinor,
                currency: stringField(payload, 'currency') ?? input.currency,
                expiresAt:
                    expiresAt === null ? null : new Date(expiresAt * 1000),
            }
        })
    }

    cancelSubscription(
        providerSubscriptionId: string
    ): Effect.Effect<
        void,
        BillingDependencyMissingError | BillingProviderError
    > {
        return Effect.gen({ self: this }, function* () {
            yield* fromAbortable(
                () =>
                    this.request(
                        'DELETE',
                        `/v1/subscriptions/${encodeURIComponent(providerSubscriptionId)}`,
                        new URLSearchParams()
                    ),
                (error) =>
                    error instanceof BillingDependencyMissingError ||
                    error instanceof BillingProviderError
                        ? error
                        : providerError(
                              'cancel the provider subscription',
                              error instanceof Error ? error.message : 'Unknown'
                          )
            )
        })
    }

    changeSubscription(
        input: StripeSubscriptionChangeInput
    ): Effect.Effect<
        void,
        BillingDependencyMissingError | BillingProviderError
    > {
        return Effect.gen({ self: this }, function* () {
            const form = new URLSearchParams()
            form.set('proration_behavior', 'always_invoice')
            form.set('items[0][price_data][currency]', input.currency)
            form.set(
                'items[0][price_data][unit_amount]',
                String(input.amountMinor)
            )
            form.set(
                'items[0][price_data][recurring][interval]',
                input.interval
            )
            form.set('items[0][price_data][product_data][name]', input.planName)
            form.set('items[0][quantity]', String(input.quantity))
            form.set('metadata[plan_id]', input.planId)
            form.set('metadata[organization_id]', input.organizationId)
            form.set('metadata[billing_account_id]', input.billingAccountId)

            yield* fromAbortable(
                () =>
                    this.request(
                        'POST',
                        `/v1/subscriptions/${encodeURIComponent(input.providerSubscriptionId)}`,
                        form
                    ),
                (error) =>
                    error instanceof BillingDependencyMissingError ||
                    error instanceof BillingProviderError
                        ? error
                        : providerError(
                              'change the provider subscription',
                              error instanceof Error ? error.message : 'Unknown'
                          )
            )
        })
    }

    payInvoice(
        providerInvoiceId: string
    ): Effect.Effect<
        void,
        BillingDependencyMissingError | BillingProviderError
    > {
        return Effect.gen({ self: this }, function* () {
            yield* fromAbortable(
                () =>
                    this.request(
                        'POST',
                        `/v1/invoices/${encodeURIComponent(providerInvoiceId)}/pay`,
                        new URLSearchParams()
                    ),
                (error) =>
                    error instanceof BillingDependencyMissingError ||
                    error instanceof BillingProviderError
                        ? error
                        : providerError(
                              'pay the provider invoice',
                              error instanceof Error ? error.message : 'Unknown'
                          )
            )
        })
    }
}

export class StripeProvider extends Context.Service<
    StripeProvider,
    StripeProviderShape
>()('bff/StripeProvider') {
    static readonly live = StripeProviderImpl
}
