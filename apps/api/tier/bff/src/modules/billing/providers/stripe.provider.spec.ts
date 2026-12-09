/* eslint-disable turbo/no-undeclared-env-vars -- the spec sets the Stripe env vars to exercise the provider; the root Turbo env allow-list is owned outside this module. */
import { createHmac } from 'node:crypto'

import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { BillingDependencyMissingError } from '../billing.errors'

import { StripeProvider, type StripeCheckoutInput } from './stripe.provider'

const SECRET = 'sk_test_123'
const WEBHOOK_SECRET = 'whsec_123'

const checkoutInput: StripeCheckoutInput = {
    planId: 'team',
    planName: 'Team',
    currency: 'usd',
    amountMinor: 4900,
    interval: 'month',
    successUrl: 'https://example.test/billing/success',
    cancelUrl: 'https://example.test/billing/cancel',
    idempotencyKey: 'checkout-key-1',
    customerId: 'cus_1',
    customerEmail: 'billing@example.test',
    organizationId: 'org-1',
    billingAccountId: 'account-1',
}

function signature(
    body: Buffer,
    secret = WEBHOOK_SECRET,
    timestamp = Math.floor(Date.now() / 1000)
): string {
    const digest = createHmac('sha256', secret)
        .update(`${String(timestamp)}.`)
        .update(body)
        .digest('hex')
    return `t=${String(timestamp)},v1=${digest}`
}

function provider() {
    return new StripeProvider.live()
}

const original = {
    secret: process.env.STRIPE_SECRET_KEY,
    webhook: process.env.STRIPE_WEBHOOK_SECRET,
    base: process.env.STRIPE_API_BASE,
}

afterEach(() => {
    if (original.secret === undefined) delete process.env.STRIPE_SECRET_KEY
    else process.env.STRIPE_SECRET_KEY = original.secret
    if (original.webhook === undefined) delete process.env.STRIPE_WEBHOOK_SECRET
    else process.env.STRIPE_WEBHOOK_SECRET = original.webhook
    if (original.base === undefined) delete process.env.STRIPE_API_BASE
    else process.env.STRIPE_API_BASE = original.base
    vi.unstubAllGlobals()
})

describe('StripeProvider.verifyWebhook', () => {
    it('accepts a fresh, correctly signed delivery', () => {
        process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET
        const body = Buffer.from('{"id":"evt_1"}')

        expect(provider().verifyWebhook(body, signature(body))).toEqual({
            ok: true,
        })
    })

    it('accepts when any v1 value matches', () => {
        process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET
        const body = Buffer.from('{"id":"evt_1"}')
        const valid = signature(body)
        const header = `${valid},v1=${'0'.repeat(64)}`

        expect(provider().verifyWebhook(body, header).ok).toBe(true)
    })

    it('rejects a signature over different bytes', () => {
        process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET
        const signed = signature(Buffer.from('{"id":"evt_1"}'))
        const answer = provider().verifyWebhook(
            Buffer.from('{"id":"evt_2"}'),
            signed
        )

        expect(answer).toMatchObject({ ok: false, status: 401 })
    })

    it('rejects a delivery outside the five-minute tolerance', () => {
        process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET
        const body = Buffer.from('{"id":"evt_1"}')
        const header = signature(
            body,
            WEBHOOK_SECRET,
            Math.floor(Date.now() / 1000) - 600
        )

        expect(provider().verifyWebhook(body, header)).toMatchObject({
            ok: false,
            status: 401,
        })
    })

    it('answers 503 when the webhook secret is not configured', () => {
        delete process.env.STRIPE_WEBHOOK_SECRET
        const body = Buffer.from('{}')

        expect(provider().verifyWebhook(body, signature(body))).toMatchObject({
            ok: false,
            status: 503,
        })
    })

    it('rejects a missing header', () => {
        process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET

        expect(
            provider().verifyWebhook(Buffer.from('{}'), undefined)
        ).toMatchObject({ ok: false, status: 401 })
    })
})

describe('StripeProvider.status', () => {
    it('reports checkout as configured while naming the missing webhook secret', () => {
        process.env.STRIPE_SECRET_KEY = SECRET
        delete process.env.STRIPE_WEBHOOK_SECRET

        const status = provider().status()

        expect(status.configured).toBe(true)
        expect(status.reason).toContain('NOT configured')
        expect(status.reason).toContain('STRIPE_WEBHOOK_SECRET')
        expect(status.reason).toContain('refused')
    })
})

describe('StripeProvider.createCheckoutSession', () => {
    it('posts the documented form and never a card field', async () => {
        process.env.STRIPE_SECRET_KEY = SECRET
        process.env.STRIPE_API_BASE = 'https://stripe.test/'
        const fetchMock = vi.fn(
            () =>
                new Response(
                    JSON.stringify({
                        id: 'cs_test_1',
                        url: 'https://checkout.stripe.test/cs_test_1',
                        amount_total: 4900,
                        currency: 'usd',
                        expires_at: 1_800_000_000,
                    }),
                    {
                        status: 200,
                        headers: { 'content-type': 'application/json' },
                    }
                )
        )
        vi.stubGlobal('fetch', fetchMock)

        const answer = await Effect.runPromise(
            provider().createCheckoutSession(checkoutInput)
        )

        expect(answer.providerSessionId).toBe('cs_test_1')
        expect(answer.url).toBe('https://checkout.stripe.test/cs_test_1')
        expect(answer.amountMinor).toBe(4900)
        expect(answer.currency).toBe('usd')

        const call = fetchMock.mock.calls[0] as unknown as [
            string,
            { method: string; headers: Record<string, string>; body: string },
        ]
        expect(call[0]).toBe('https://stripe.test/v1/checkout/sessions')
        expect(call[1].method).toBe('POST')
        expect(call[1].headers.authorization).toBe(`Bearer ${SECRET}`)
        expect(call[1].headers['idempotency-key']).toBe('checkout-key-1')
        const form = new URLSearchParams(call[1].body)
        expect(form.get('mode')).toBe('subscription')
        expect(form.get('line_items[0][quantity]')).toBe('1')
        expect(form.get('line_items[0][price_data][currency]')).toBe('usd')
        expect(form.get('line_items[0][price_data][unit_amount]')).toBe('4900')
        expect(form.get('line_items[0][price_data][recurring][interval]')).toBe(
            'month'
        )
        expect(form.get('customer')).toBe('cus_1')
        expect(form.get('metadata[billing_account_id]')).toBe('account-1')
        expect(form.get('metadata[plan_id]')).toBe('team')
        expect(form.get('metadata[organization_id]')).toBe('org-1')
        expect(form.get('success_url')).toBe(checkoutInput.successUrl)
        expect(form.get('cancel_url')).toBe(checkoutInput.cancelUrl)
        for (const key of form.keys()) {
            expect(key.toLowerCase()).not.toContain('card')
        }
        expect(call[1].body.toLowerCase()).not.toContain('cvc')
        expect(call[1].body.toLowerCase()).not.toContain('number=')
    })

    it('fails with a typed dependency error when the key is absent', async () => {
        delete process.env.STRIPE_SECRET_KEY

        const result = await Effect.runPromise(
            Effect.result(provider().createCheckoutSession(checkoutInput))
        )

        expect(result._tag).toBe('Failure')
        if (result._tag === 'Failure') {
            expect(result.failure).toBeInstanceOf(BillingDependencyMissingError)
        }
    })
})

describe('StripeProvider provider calls', () => {
    it('cancels the provider subscription with DELETE', async () => {
        process.env.STRIPE_SECRET_KEY = SECRET
        process.env.STRIPE_API_BASE = 'https://stripe.test'
        const fetchMock = vi.fn(
            () => new Response(JSON.stringify({ id: 'sub_1' }), { status: 200 })
        )
        vi.stubGlobal('fetch', fetchMock)

        await Effect.runPromise(provider().cancelSubscription('sub_1'))

        const call = fetchMock.mock.calls[0] as unknown as [
            string,
            { method: string },
        ]
        expect(call[0]).toBe('https://stripe.test/v1/subscriptions/sub_1')
        expect(call[1].method).toBe('DELETE')
    })

    it('pays the provider invoice', async () => {
        process.env.STRIPE_SECRET_KEY = SECRET
        process.env.STRIPE_API_BASE = 'https://stripe.test'
        const fetchMock = vi.fn(
            () =>
                new Response(JSON.stringify({ id: 'in_1', status: 'paid' }), {
                    status: 200,
                })
        )
        vi.stubGlobal('fetch', fetchMock)

        await Effect.runPromise(provider().payInvoice('in_1'))

        const call = fetchMock.mock.calls[0] as unknown as [string]
        expect(call[0]).toBe('https://stripe.test/v1/invoices/in_1/pay')
    })
})
