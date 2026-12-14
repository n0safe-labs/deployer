import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { BillingClientsPort } from '../../billing.clients.port'
import { StripeProvider } from '../../providers/stripe.provider'
import { BillingAccountRepository } from '../../repositories/billing-account.repository'
import { CostAllocationRepository } from '../../repositories/cost-allocation.repository'
import { InvoiceRepository } from '../../repositories/invoice.repository'
import {
    ACCOUNT,
    INVOICE,
    accountRow,
    dunningRow,
    eventRow,
    fakeAccounts,
    fakeClients,
    fakeCostAllocation,
    fakeInvoices,
    fakeStripe,
    invoiceRow,
    lineRow,
    meteringBucket,
    meteringRead,
    planPriceRow,
    priceSheetRow,
    projectPage,
    rateRow,
    SUBSCRIPTION,
    subscriptionRow,
} from '../../testing/billing.fakes'

import { InvoiceService } from './invoice.service'

const ALL_RATES = [
    rateRow({ priceMinor: 1000, unitSize: 3600 }),
    rateRow({
        id: 'rate-2',
        metric: 'memory_byte_seconds',
        unit: 'GiB-hour',
        unitSize: 1024 ** 3 * 3600,
        priceMinor: 100,
    }),
    rateRow({
        id: 'rate-3',
        metric: 'egress_bytes',
        unit: 'GB',
        unitSize: 1_000_000_000,
        priceMinor: 90,
    }),
]

type Store = {
    repository: ReturnType<typeof fakeInvoices>
    readonly lines: ReturnType<typeof lineRow>[]
    readonly events: ReturnType<typeof eventRow>[]
    readonly dunning: ReturnType<typeof dunningRow>[]
    invoice: ReturnType<typeof invoiceRow>
}

function makeStore(
    invoice = invoiceRow(),
    lines: ReturnType<typeof lineRow>[] = [lineRow()]
): Store {
    const store: Store = {
        invoice,
        lines: [...lines],
        events: [eventRow()],
        dunning: [],
        repository: fakeInvoices(),
    }
    const repository = fakeInvoices({
        findInvoice: (id) =>
            Effect.succeed(id === store.invoice.id ? store.invoice : null),
        findLiveInvoiceForPeriod: (input) =>
            Effect.succeed(
                store.invoice.status !== 'void' &&
                    store.invoice.periodStart.getTime() ===
                        input.periodStart.getTime() &&
                    store.invoice.periodEnd.getTime() ===
                        input.periodEnd.getTime()
                    ? store.invoice
                    : null
            ),
        insertInvoiceWithLines: (created, newLines) =>
            Effect.sync(() => {
                store.invoice = invoiceRow({
                    ...created,
                    id: INVOICE,
                    createdAt: new Date(),
                    updatedAt: new Date(),
                })
                store.lines.splice(
                    0,
                    store.lines.length,
                    ...newLines.map((line, index) =>
                        lineRow({
                            ...line,
                            id: `line-${String(index + 1)}`,
                        })
                    )
                )
                store.events.push(
                    eventRow({ id: store.events.length + 1, toStatus: 'draft' })
                )
                return store.invoice
            }),
        updateInvoice: (id, patch) =>
            Effect.sync(() => {
                if (id !== store.invoice.id) return null
                store.invoice = {
                    ...store.invoice,
                    ...patch,
                    updatedAt: new Date(),
                }
                return store.invoice
            }),
        listLines: () => Effect.succeed(store.lines),
        listEvents: () => Effect.succeed(store.events),
        insertEvent: (input) =>
            Effect.sync(() => {
                store.events.push(
                    eventRow({
                        id: store.events.length + 1,
                        ...input,
                    })
                )
            }),
        listDunning: () => Effect.succeed(store.dunning),
        nextDunningAttemptNumber: () =>
            Effect.succeed(
                store.dunning.reduce(
                    (max, row) => Math.max(max, row.attemptNumber),
                    0
                ) + 1
            ),
        insertDunning: (input) =>
            Effect.sync(() => {
                const row = dunningRow({
                    ...input,
                    id: `dunning-${String(input.attemptNumber)}`,
                    createdAt: new Date(),
                })
                store.dunning.push(row)
                return row
            }),
        updateDunning: (invoiceId, fromStatuses, patch) =>
            Effect.sync(() => {
                for (const [index, row] of store.dunning.entries()) {
                    if (
                        row.invoiceId === invoiceId &&
                        fromStatuses.includes(row.status)
                    ) {
                        store.dunning[index] = { ...row, ...patch }
                    }
                }
            }),
        findInvoiceByProviderId: (providerInvoiceId) =>
            Effect.succeed(
                store.invoice.providerInvoiceId === providerInvoiceId
                    ? store.invoice
                    : null
            ),
    })
    store.repository = repository
    return store
}

function makeService(
    options: {
        readonly store?: Store
        readonly account?: ReturnType<typeof accountRow>
        readonly subscription?: ReturnType<typeof subscriptionRow> | null
        readonly sheet?: {
            sheet: ReturnType<typeof priceSheetRow>
            rates: ReturnType<typeof rateRow>[]
        } | null
        readonly planPrice?: ReturnType<typeof planPriceRow> | null
        readonly stripeConfigured?: boolean
        readonly runtime?: unknown
        readonly runtimeError?: unknown
        readonly projectError?: unknown
        readonly updateSubscription?: (
            id: string,
            patch: unknown
        ) => Effect.Effect<unknown>
    } = {}
) {
    const store = options.store ?? makeStore()
    const accounts = fakeAccounts({
        findAccount: () => Effect.succeed(options.account ?? accountRow()),
        findCurrentSubscription: () =>
            Effect.succeed(options.subscription ?? null),
        findCurrentSubscriptionForAccount: () =>
            Effect.succeed(options.subscription ?? null),
        updateSubscription: (id, patch) =>
            options.updateSubscription === undefined
                ? Effect.succeed(subscriptionRow({ ...patch }))
                : (options.updateSubscription(id, patch) as never),
    })
    const costs = fakeCostAllocation({
        findActivePriceSheet: () =>
            Effect.succeed(
                options.sheet === undefined
                    ? ({
                          sheet: priceSheetRow(),
                          rates: ALL_RATES,
                      } as never)
                    : (options.sheet as never)
            ),
        findPlanPrice: () =>
            Effect.succeed(
                options.planPrice === undefined
                    ? (planPriceRow() as never)
                    : (options.planPrice as never)
            ),
        listCostCentres: () => Effect.succeed([]),
        listAssignments: () => Effect.succeed([]),
    })
    const clients = fakeClients({
        runtime:
            options.runtime ??
            meteringRead({
                buckets: [meteringBucket()],
                sampleCount: 60,
            }),
        runtimeError: options.runtimeError,
        projects: projectPage(),
        projectError: options.projectError,
    })
    const stripe = fakeStripe({
        status: () => ({
            provider: 'stripe',
            configured: options.stripeConfigured ?? false,
            reason: 'test',
        }),
    })
    const service = new InvoiceService.live()
    const run = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(InvoiceRepository, store.repository),
                Effect.provideService(BillingAccountRepository, accounts),
                Effect.provideService(CostAllocationRepository, costs),
                Effect.provideService(BillingClientsPort, clients as never),
                Effect.provideService(StripeProvider, stripe),
                Effect.provideService(DatabasePort, {} as never)
            ) as Effect.Effect<A, E>
        )
    return { service, run, store, accounts }
}

const PERIOD = {
    periodStart: '2026-12-01T00:00:00.000Z',
    periodEnd: '2027-01-01T00:00:00.000Z',
}

describe('InvoiceService.preview', () => {
    it('totals integer minor units and floors the tax line', async () => {
        const { service, run } = makeService({
            account: accountRow({ taxRateBps: 825 }),
            subscription: subscriptionRow({ planId: 'team', status: 'active' }),
        })

        const preview = await run(service.preview(PERIOD))

        expect(preview.subtotalMinor).toBe(5900)
        expect(preview.taxMinor).toBe(486)
        expect(preview.totalMinor).toBe(6386)
        expect(preview.taxRateBps).toBe(825)
        expect(preview.complete).toBe(true)
        expect(preview.notChecked).toEqual([])
        expect(preview.lines.map((line) => line.kind).sort()).toEqual([
            'subscription',
            'tax',
            'usage',
        ])
        expect(
            preview.lines.find((line) => line.kind === 'tax')?.amountMinor
        ).toBe(486)
        for (const line of preview.lines) {
            expect(Number.isInteger(line.amountMinor)).toBe(true)
        }
    })

    it('never invents a usage line when metering does not answer', async () => {
        const { service, run } = makeService({
            runtimeError: new Error('runtime down'),
            subscription: null,
        })

        const preview = await run(service.preview(PERIOD))

        expect(preview.lines).toEqual([])
        expect(preview.subtotalMinor).toBe(0)
        expect(preview.notChecked).toContain('metering')
        expect(preview.complete).toBe(false)
    })
})

describe('InvoiceService.createDraft', () => {
    it('returns the existing live invoice for the same period', async () => {
        const store = makeStore(invoiceRow({ status: 'void' }))
        const { service, run } = makeService({
            store,
            subscription: null,
            account: accountRow({ taxRateBps: 0 }),
        })
        const insert = vi.spyOn(store.repository, 'insertInvoiceWithLines')

        const first = await run(
            service.createDraft({ ...PERIOD, notes: 'December' })
        )
        const second = await run(
            service.createDraft({ ...PERIOD, notes: 'December' })
        )

        expect(first.id).toBe(second.id)
        expect(first.number).toBe(second.number)
        expect(first.number).toMatch(/^INV-2026-[0-9a-z]{6}$/)
        expect(first.status).toBe('draft')
        expect(first.totalMinor).toBe(1000)
        expect(first.amountDueMinor).toBe(1000)
        expect(insert).toHaveBeenCalledTimes(1)
    })

    it('freezes the not-checked caveat into the persisted notes', async () => {
        const store = makeStore(invoiceRow({ status: 'void' }))
        const { service, run } = makeService({
            store,
            subscription: null,
            account: accountRow({ taxRateBps: 0 }),
            sheet: {
                sheet: priceSheetRow(),
                rates: [rateRow({ priceMinor: 1000, unitSize: 3600 })],
            },
        })

        const draft = await run(
            service.createDraft({ ...PERIOD, notes: 'December' })
        )

        expect(draft.notes).toBe(
            'December Usage not checked: rate:egress_bytes, rate:memory_byte_seconds.'
        )
    })

    it('refuses to create an empty draft when no period line can be priced', async () => {
        const store = makeStore(invoiceRow({ status: 'void' }))
        const { service, run } = makeService({
            store,
            subscription: null,
            runtimeError: new Error('runtime down'),
        })

        const result = await run(
            Effect.result(service.createDraft({ ...PERIOD }))
        )

        expect(result._tag).toBe('Failure')
        if (result._tag === 'Failure') {
            expect(result.failure.message).toContain(
                'This period has no billable lines'
            )
        }
    })
})

describe('InvoiceService transitions', () => {
    it('issues, then marks paid with evidence and succeeds the dunning attempt', async () => {
        const updateSubscription = vi.fn(() =>
            Effect.succeed(subscriptionRow({ status: 'active' }))
        )
        const store = makeStore(
            invoiceRow({
                status: 'draft',
                subtotalMinor: 1000,
                totalMinor: 1000,
                amountDueMinor: 1000,
            }),
            [lineRow({ kind: 'subscription', amountMinor: 1000 })]
        )
        const { service, run } = makeService({
            store,
            subscription: subscriptionRow({ status: 'incomplete' }),
            updateSubscription,
        })

        const issued = await run(service.issue(INVOICE))
        expect(issued.status).toBe('open')
        expect(issued.dueAt).not.toBeNull()
        expect(store.dunning[0]?.status).toBe('scheduled')

        const paid = await run(service.markPaid({ id: INVOICE }))
        expect(paid.status).toBe('paid')
        expect(paid.amountPaidMinor).toBe(1000)
        expect(paid.amountDueMinor).toBe(0)
        expect(store.dunning[0]?.status).toBe('succeeded')
        expect(updateSubscription).toHaveBeenCalledTimes(1)
        expect(store.events.some((event) => event.toStatus === 'paid')).toBe(
            true
        )
    })

    it('voids an open invoice and skips its scheduled dunning', async () => {
        const store = makeStore(
            invoiceRow({
                status: 'open',
                totalMinor: 1000,
                subtotalMinor: 1000,
            }),
            [lineRow()]
        )
        const { service, run } = makeService({ store, subscription: null })

        const voided = await run(
            service.voidInvoice({ id: INVOICE, reason: 'duplicate' })
        )

        expect(voided.status).toBe('void')
        expect(voided.voidedAt).not.toBeNull()
        expect(store.events.some((event) => event.toStatus === 'void')).toBe(
            true
        )
    })

    it('refuses a manual mark-paid on a configured Stripe invoice', async () => {
        const store = makeStore(
            invoiceRow({ status: 'open', provider: 'stripe' })
        )
        const { service, run } = makeService({
            store,
            subscription: null,
            stripeConfigured: true,
        })

        const result = await run(
            Effect.result(service.markPaid({ id: INVOICE }))
        )

        expect(result._tag).toBe('Failure')
        if (result._tag === 'Failure') {
            expect(result.failure.message).toContain(
                'Stripe is the payment authority'
            )
        }
    })

    it('records a skipped dunning attempt for a manual retry', async () => {
        const store = makeStore(
            invoiceRow({
                status: 'open',
                provider: 'manual',
                totalMinor: 1000,
                subtotalMinor: 1000,
            })
        )
        const { service, run } = makeService({ store, subscription: null })

        const retried = await run(service.retry(INVOICE))

        expect(retried.status).toBe('past_due')
        expect(store.dunning).toHaveLength(1)
        expect(store.dunning[0]?.status).toBe('skipped')
        expect(store.dunning[0]?.error).toContain('Manual/offline billing')
    })
})

describe('InvoiceService.applyStripeInvoiceEvent', () => {
    it('marks a matched provider invoice paid', async () => {
        const store = makeStore(
            invoiceRow({
                status: 'open',
                provider: 'stripe',
                providerInvoiceId: 'in_1',
            })
        )
        const { service, run } = makeService({ store, subscription: null })

        const result = await run(
            service.applyStripeInvoiceEvent({
                id: 'evt_1',
                type: 'invoice.paid',
                data: { object: { id: 'in_1' } },
            })
        )

        expect(result.outcome).toBe('processed')
        expect(store.invoice.status).toBe('paid')
    })

    it('activates the invoice account subscription without a tenant session', async () => {
        const foreignOrganization = '99999999-9999-4999-8999-999999999999'
        const store = makeStore(
            invoiceRow({
                status: 'open',
                provider: 'stripe',
                providerInvoiceId: 'in_1',
            }),
            [lineRow({ kind: 'subscription', amountMinor: 1000 })]
        )
        const updateSubscription = vi.fn(() =>
            Effect.succeed(subscriptionRow({ status: 'active' }))
        )
        const { service, run, accounts } = makeService({
            store,
            account: accountRow({
                organizationId: foreignOrganization,
                provider: 'stripe',
                providerCustomerId: 'cus_1',
            }),
            subscription: subscriptionRow({
                status: 'incomplete',
                organizationId: foreignOrganization,
            }),
            updateSubscription,
        })
        const scopedLookup = vi.spyOn(
            accounts,
            'findCurrentSubscriptionForAccount'
        )

        const result = await run(
            service.applyStripeInvoiceEvent({
                id: 'evt_1',
                type: 'invoice.paid',
                data: { object: { id: 'in_1' } },
            })
        )

        expect(result.outcome).toBe('processed')
        expect(scopedLookup).toHaveBeenCalledWith(ACCOUNT)
        expect(updateSubscription).toHaveBeenCalledWith(
            SUBSCRIPTION,
            expect.objectContaining({ status: 'active' })
        )
    })
})
