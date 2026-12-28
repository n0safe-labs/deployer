import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClients } from '@deployer/shared/server'

import { StripeProvider } from '../../providers/stripe.provider'
import { BillingAccountRepository } from '../../repositories/billing-account.repository'
import { CostAllocationRepository } from '../../repositories/cost-allocation.repository'
import { InvoiceRepository } from '../../repositories/invoice.repository'
import {
    fakeAccounts,
    fakeCostAllocation,
    fakeInvoices,
    fakeStripe,
    webhookEventRow,
} from '../../testing/billing.fakes'

import { BillingAccountService } from '../billing-account/billing-account.service'
import { BillingWebhookService } from './billing-webhook.service'
import { InvoiceService } from '../invoice/invoice.service'

function makeService(
    options: {
        readonly verified?: boolean
        readonly existing?: ReturnType<typeof webhookEventRow> | null
        readonly dispatch?: Effect.Effect<
            {
                readonly outcome: 'processed' | 'ignored'
                readonly detail: string
            },
            unknown
        >
    } = {}
) {
    const mark = vi.fn(() => Effect.succeed(undefined))
    const insert = vi.fn(() =>
        Effect.succeed(
            options.existing === undefined || options.existing === null
                ? {
                      row: webhookEventRow(),
                      inserted: true,
                  }
                : { row: options.existing, inserted: false }
        )
    )
    const accounts = fakeAccounts({
        insertWebhookEvent: insert,
        markWebhookEvent: mark,
    })
    const stripe = fakeStripe({
        verifyWebhook: () =>
            options.verified === false
                ? {
                      ok: false,
                      status: 401,
                      reason: 'bad signature',
                  }
                : { ok: true },
    })
    const accountService = {
        handleStripeEvent: () =>
            options.dispatch ??
            Effect.succeed({ outcome: 'processed', detail: 'ok' }),
    }
    const service = new BillingWebhookService.live()
    const run = (rawBody: Buffer | undefined) =>
        Effect.runPromise(
            service.handle(rawBody, 't=1,v1=abc').pipe(
                Effect.provideService(BillingAccountRepository, accounts),
                Effect.provideService(
                    BillingAccountService,
                    accountService as never
                ),
                Effect.provideService(StripeProvider, stripe),
                Effect.provideService(InvoiceService, {} as never),
                Effect.provideService(InvoiceRepository, fakeInvoices()),
                Effect.provideService(
                    CostAllocationRepository,
                    fakeCostAllocation()
                ),
                Effect.provideService(ServiceClients, {} as never),
                Effect.provideService(PlatformSecret, {
                    get: () => Effect.succeed('platform-secret'),
                    accepted: () => Effect.succeed([]),
                } as never)
            )
        )
    return { service, run, mark, insert }
}

const EVENT = Buffer.from(
    JSON.stringify({
        id: 'evt_1',
        type: 'checkout.session.completed',
        data: { object: { id: 'cs_1' } },
    })
)

describe('BillingWebhookService', () => {
    it('answers 400 and names the raw-body parser when the bytes were lost', async () => {
        const { run } = makeService()

        const result = await run(undefined)

        expect(result.status).toBe(400)
        expect(String(result.body.message)).toContain('raw body')
        expect(String(result.body.message)).toContain('shared HTTP edge')
    })

    it('rejects a bad signature without applying the payload', async () => {
        const { run, insert } = makeService({ verified: false })

        const result = await run(EVENT)

        expect(result.status).toBe(401)
        expect(insert).not.toHaveBeenCalled()
    })

    it('marks the ledger row processed after a successful dispatch', async () => {
        const { run, mark } = makeService()

        const result = await run(EVENT)

        expect(result.status).toBe(200)
        expect((result.body as Record<string, unknown>).outcome).toBe(
            'processed'
        )
        expect(mark).toHaveBeenCalledWith('webhook-1', 'processed', null)
    })

    it('answers duplicate for a replay of a processed event', async () => {
        const { run, mark, insert } = makeService({
            existing: webhookEventRow({ status: 'processed' }),
        })

        const result = await run(EVENT)

        expect(result.status).toBe(200)
        expect((result.body as Record<string, unknown>).duplicate).toBe(true)
        expect(insert).toHaveBeenCalledTimes(1)
        expect(mark).not.toHaveBeenCalled()
    })

    it('records a failed processing attempt and answers 500', async () => {
        const { run, mark } = makeService({
            dispatch: Effect.fail(new Error('database exploded')),
        })

        const result = await run(EVENT)

        expect(result.status).toBe(500)
        expect(mark).toHaveBeenCalledWith(
            'webhook-1',
            'failed',
            'database exploded'
        )
    })
})
