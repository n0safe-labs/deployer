import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    BILLING_BUYER_TAX_ID_SETTING,
    BILLING_SELLER_TAX_ID_SETTING,
} from '@deployer/bff-contracts/modules/billing'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { BillingClientsPort } from '@/modules/billing/billing.clients.port'
import { BillingAccountService } from '@/modules/billing/services/billing-account/billing-account.service'

import { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import {
    BillingMissingTaxIdentityError,
    BillingNotFoundError,
    BillingPlanChangeRefusedError,
    BillingValidationError,
} from '../billing.errors'
import { StripeProvider } from '../providers/stripe.provider'
import { BillingAccountRepository } from '../repositories/billing-account.repository'
import { CostAllocationRepository } from '../repositories/cost-allocation.repository'
import { InvoiceRepository } from '../repositories/invoice.repository'
import { BillingSelfServeRepository } from '../repositories/self-serve.repository'
import {
    ACCOUNT,
    INVOICE,
    ORG,
    PROJECT,
    accountRow,
    fakeAccounts,
    fakeClients,
    fakeCostAllocation,
    fakeInvoices,
    fakeSelfServe,
    fakeStripe,
    invoiceArtifactRow,
    invoiceRow,
    lineRow,
    meteringBucket,
    meteringRead,
    planChangeRow,
    planPriceRow,
    priceSheetRow,
    projectPage,
    rateRow,
    subscriptionRow,
} from '../testing/billing.fakes'


import { BillingSelfServeService } from './billing-self-serve.service'

const ACTOR = { userId: 'user-1', label: 'Ada' }
const GIB = 1024 ** 3

function makeService(
    options: {
        readonly account?: ReturnType<typeof accountRow>
        readonly subscription?: ReturnType<typeof subscriptionRow> | null
        readonly stripeConfigured?: boolean
        readonly prices?: Readonly<Record<string, number | null>>
        readonly limits?: Readonly<
            Record<
                string,
                { seats: number; services: number; storageBytes: number }
            >
        >
        readonly projects?: unknown
        readonly buckets?: readonly unknown[]
        readonly appConfig?: Readonly<Record<string, string>>
        readonly artifact?: ReturnType<typeof invoiceArtifactRow> | null
        readonly invoice?: ReturnType<typeof invoiceRow>
        readonly lines?: readonly ReturnType<typeof lineRow>[]
        readonly sheets?: readonly unknown[]
    } = {}
) {
    const prices: Readonly<Record<string, number | null>> = options.prices ?? {
        team: 1000,
        enterprise: 2000,
        free: 0,
    }
    const limits: NonNullable<typeof options.limits> = options.limits ?? {
        team: { seats: 250, services: 200, storageBytes: 500 * GIB },
        enterprise: {
            seats: 1000,
            services: 500,
            storageBytes: 5 * 1024 * GIB,
        },
        free: { seats: 50, services: 20, storageBytes: 10 * GIB },
    }
    const account = options.account ?? accountRow({ taxId: 'BUYER-TAX-1' })
    const subscription =
        options.subscription === undefined
            ? subscriptionRow({
                  planId: 'team',
                  status: 'active',
                  provider: 'manual',
                  quantity: 2,
                  currentPeriodStart: new Date('2026-12-01T00:00:00.000Z'),
                  currentPeriodEnd: new Date('2027-01-01T00:00:00.000Z'),
              })
            : options.subscription

    const updateSubscription = vi.fn(
        (id: string, patch: Record<string, unknown>) =>
            Effect.succeed(
                subscriptionRow({
                    ...(subscription ?? subscriptionRow()),
                    id,
                    ...patch,
                })
            )
    )
    const insertSubscription = vi.fn((input: unknown) =>
        Effect.succeed(subscriptionRow(input as never))
    )
    const accounts = fakeAccounts({
        findAccount: () => Effect.succeed(account),
        findAccountById: (id) =>
            Effect.succeed(id === account.id ? account : null),
        findCurrentSubscription: () => Effect.succeed(subscription),
        updateSubscription: updateSubscription,
        insertSubscription: insertSubscription,
    })
    const costs = fakeCostAllocation({
        findPlanPrice: (planId) => {
            const amount = prices[planId]
            return Effect.succeed(
                amount === undefined || amount === null
                    ? null
                    : planPriceRow({ planId, amountMinor: amount })
            )
        },
        listPriceSheets: () =>
            Effect.succeed(
                (options.sheets ?? [
                    { sheet: priceSheetRow(), rates: [rateRow()] },
                ]) as never
            ),
    })
    const insertPlanChange = vi.fn((input: unknown) =>
        Effect.succeed(planChangeRow(input as never))
    )
    const upsertInvoiceArtifact = vi.fn((input: never) =>
        Effect.succeed(
            invoiceArtifactRow({
                invoiceId: (input as { invoiceId: string }).invoiceId,
                number: (input as { number: string }).number,
                filename: (input as { filename: string }).filename,
                byteLength: (input as { byteLength: number }).byteLength,
                sha256: (input as { sha256: string }).sha256,
                content: (input as { content: Buffer }).content,
            })
        )
    )
    const selfServe = fakeSelfServe({
        findPlanLimits: (planId) => Effect.succeed(limits[planId] ?? null),
        listPlanChanges: () =>
            Effect.succeed({ rows: [planChangeRow()], total: 1 }),
        insertPlanChange: insertPlanChange,
        findAppConfigValue: (key) =>
            Effect.succeed(options.appConfig?.[key] ?? null),
        findInvoiceArtifactByInvoiceId: () =>
            Effect.succeed(options.artifact ?? null),
        upsertInvoiceArtifact: upsertInvoiceArtifact as never,
    })
    const invoices = fakeInvoices({
        findInvoice: (id) =>
            Effect.succeed(
                id === (options.invoice?.id ?? INVOICE)
                    ? (options.invoice ?? invoiceRow())
                    : null
            ),
        listLines: () => Effect.succeed(options.lines ?? [lineRow()]),
    })
    const changeSubscription = vi.fn(() => Effect.succeed(undefined))
    const stripe = fakeStripe({
        status: () => ({
            provider: 'stripe',
            configured: options.stripeConfigured ?? false,
            reason: 'test',
        }),
        changeSubscription,
    })
    const appendAudit = vi.fn((_input: { action: string }) =>
        Effect.succeed({ id: 42 } as never)
    )
    const audit = {
        append: appendAudit,
        recordQuietly: () => Effect.void,
    } as never

    const service = new BillingSelfServeService.live()
    const accountService = new BillingAccountService.live()
    const run = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(BillingAccountRepository, accounts),
                Effect.provideService(CostAllocationRepository, costs),
                Effect.provideService(InvoiceRepository, invoices),
                Effect.provideService(BillingSelfServeRepository, selfServe),
                Effect.provideService(
                    BillingClientsPort,
                    fakeClients({
                        projects: options.projects ?? projectPage(),
                        runtime: meteringRead({
                            buckets: options.buckets ?? [meteringBucket()],
                        }),
                    }) as never
                ),
                Effect.provideService(StripeProvider, stripe),
                Effect.provideService(BillingAccountService, accountService),
                Effect.provideService(PlatformAuditService, audit),
                Effect.provideService(PlatformAuditRepository, {} as never),
                Effect.provideService(DatabasePort, {} as never)
            ) as Effect.Effect<A, E>
        )
    return {
        service,
        run,
        stripe,
        changeSubscription,
        insertPlanChange,
        upsertInvoiceArtifact,
        updateSubscription,
        appendAudit,
    }
}

function usageProjects(members: number, services: number): unknown {
    return {
        data: [
            {
                id: PROJECT,
                name: 'Platform',
                ownerId: 'user-1',
                planId: 'team',
                plan: {
                    id: 'team',
                    name: 'Team',
                    description: null,
                    entitlements: {
                        seats: 250,
                        projects: 1000,
                        services: 200,
                        concurrency: 10,
                        deploysPerMonth: 25_000,
                        storageBytes: 500 * GIB,
                    },
                },
                usage: { deploymentsThisMonth: 0, liveDeployments: 0 },
                archivedAt: null,
                settings: {},
                _count: { members, services },
            },
        ],
        meta: { total: 1, limit: 100, offset: 0 },
    }
}

describe('BillingSelfServeService.previewPlanChange', () => {
    it('prices the target from stored rows and explains the proration', async () => {
        const { service, run } = makeService()

        const preview = await run(
            service.previewPlanChange({ targetPlanId: 'enterprise', seats: 5 })
        )

        expect(preview.targetPlan).toMatchObject({
            planId: 'enterprise',
            priceAmountMinor: 2000,
            currency: 'usd',
        })
        expect(preview.currentPlan?.planId).toBe('team')
        expect(preview.seatDelta).toBe(3)
        expect(preview.refusal).toBeNull()
        expect(preview.lines).toHaveLength(3)
        const components =
            (preview.lines[0]?.amountMinor ?? 0) +
            (preview.lines[1]?.amountMinor ?? 0)
        expect(components).toBe(preview.proratedChargeMinor)
    })

    it('carries a typed refusal when usage exceeds the target plan', async () => {
        const { service, run } = makeService({
            projects: usageProjects(80, 25),
            buckets: [meteringBucket({ storageBytesMax: 20 * GIB })],
        })

        const preview = await run(
            service.previewPlanChange({ targetPlanId: 'free', seats: 10 })
        )

        expect(preview.refusal?.code).toBe('below_current_usage')
        expect(preview.refusal?.exceeding).toEqual(
            expect.arrayContaining([
                { kind: 'seats', current: 80, limit: 50 },
                { kind: 'services', current: 25, limit: 20 },
                { kind: 'storage', current: 20 * GIB, limit: 10 * GIB },
            ])
        )
    })

    it('refuses a plan with no stored price instead of inventing one', async () => {
        const { service, run } = makeService({
            prices: { team: 1000, enterprise: null },
        })

        const result = await run(
            Effect.result(
                service.previewPlanChange({
                    targetPlanId: 'enterprise',
                    seats: 5,
                })
            )
        )

        expect(result._tag).toBe('Failure')
        if (result._tag === 'Failure') {
            expect(result.failure).toBeInstanceOf(BillingValidationError)
            expect(result.failure.message).toContain('No stored monthly price')
        }
    })
})

describe('BillingSelfServeService.applyPlanChange', () => {
    it('applies a manual change through the account path and records history + audit', async () => {
        const harness = makeService()

        const applied = await harness.run(
            harness.service.applyPlanChange(ACTOR, {
                targetPlanId: 'enterprise',
                seats: 5,
            })
        )

        expect(applied.toPlanId).toBe('enterprise')
        expect(applied.toSeats).toBe(5)
        expect(applied.fromPlanId).toBe('team')
        expect(applied.fromSeats).toBe(2)
        expect(applied.auditRef).toBe('42')
        expect(harness.insertPlanChange).toHaveBeenCalledTimes(1)
        expect(harness.appendAudit).toHaveBeenCalledTimes(1)
        const auditInput = (harness.appendAudit.mock.calls[0]?.[0] ?? {}) as {
            action?: string
        }
        expect(auditInput.action).toBe('billing.plan_change.applied')
        // The seat quantity reached the existing subscription update path.
        expect(harness.updateSubscription).toHaveBeenCalledWith(
            expect.any(String),
            expect.objectContaining({ quantity: 5 })
        )
    })

    it('throws the typed below-usage refusal and touches no provider', async () => {
        const harness = makeService({
            projects: usageProjects(80, 1),
            buckets: [meteringBucket({ storageBytesMax: 0 })],
        })

        const result = await harness.run(
            Effect.result(
                harness.service.applyPlanChange(ACTOR, {
                    targetPlanId: 'free',
                    seats: 10,
                })
            )
        )

        expect(result._tag).toBe('Failure')
        if (result._tag === 'Failure') {
            expect(result.failure).toBeInstanceOf(BillingPlanChangeRefusedError)
            const failure = result.failure as BillingPlanChangeRefusedError
            expect(failure.code).toBe('below_current_usage')
            expect(failure.exceeding).toEqual([
                { kind: 'seats', current: 80, limit: 50 },
            ])
            expect(result.failure.message).toContain('80 seats')
            expect(result.failure.message).toContain('Free')
        }
        expect(harness.changeSubscription).not.toHaveBeenCalled()
        expect(harness.insertPlanChange).not.toHaveBeenCalled()
        expect(harness.appendAudit).not.toHaveBeenCalled()
    })

    it('changes a live Stripe subscription through the faked provider', async () => {
        const harness = makeService({
            account: accountRow({
                provider: 'stripe',
                providerCustomerId: 'cus_1',
                taxId: 'BUYER-TAX-1',
            }),
            subscription: subscriptionRow({
                planId: 'team',
                status: 'active',
                provider: 'stripe',
                providerSubscriptionId: 'sub_1',
                quantity: 2,
                currentPeriodStart: new Date('2026-12-01T00:00:00.000Z'),
                currentPeriodEnd: new Date('2027-01-01T00:00:00.000Z'),
            }),
            stripeConfigured: true,
        })

        const applied = await harness.run(
            harness.service.applyPlanChange(ACTOR, {
                targetPlanId: 'enterprise',
                seats: 5,
            })
        )

        expect(applied.provider).toBe('stripe')
        expect(harness.changeSubscription).toHaveBeenCalledTimes(1)
        expect(harness.changeSubscription).toHaveBeenCalledWith(
            expect.objectContaining({
                providerSubscriptionId: 'sub_1',
                planId: 'enterprise',
                amountMinor: 2000,
                quantity: 5,
                currency: 'usd',
            })
        )
        expect(harness.updateSubscription).toHaveBeenCalledWith(
            expect.any(String),
            expect.objectContaining({ planId: 'enterprise', quantity: 5 })
        )
    })

    it('lists the applied-change history', async () => {
        const { service, run } = makeService()

        const history = await run(
            service.listPlanChanges({ offset: 0, limit: 20 })
        )

        expect(history.total).toBe(1)
        expect(history.changes[0]?.toPlanId).toBe('enterprise')
        expect(history.changes[0]?.billingAccountId).toBe(ACCOUNT)
    })
})

describe('BillingSelfServeService.invoicePdf', () => {
    const sellerConfig = {
        'billing.seller.name': JSON.stringify('Seller Co'),
        'billing.seller.taxId': JSON.stringify('SELLER-TAX-1'),
        'billing.seller.address': JSON.stringify('1 Way'),
    }

    it('refuses by exact setting key when the seller tax ID is missing', async () => {
        const harness = makeService({
            appConfig: {
                'billing.seller.name': sellerConfig['billing.seller.name'],
            },
        })

        const result = await harness.run(
            Effect.result(harness.service.invoicePdf(INVOICE))
        )

        expect(result._tag).toBe('Failure')
        if (result._tag === 'Failure') {
            expect(result.failure).toBeInstanceOf(
                BillingMissingTaxIdentityError
            )
            const failure = result.failure as BillingMissingTaxIdentityError
            expect(failure.missingSetting).toBe(BILLING_SELLER_TAX_ID_SETTING)
            expect(failure.missingSetting).toBe('billing.seller.taxId')
            expect(result.failure.message).toContain('billing.seller.taxId')
        }
        expect(harness.upsertInvoiceArtifact).not.toHaveBeenCalled()
    })

    it('refuses by exact setting key when the buyer tax ID is missing', async () => {
        const harness = makeService({
            account: accountRow({ taxId: null }),
            appConfig: sellerConfig,
        })

        const result = await harness.run(
            Effect.result(harness.service.invoicePdf(INVOICE))
        )

        expect(result._tag).toBe('Failure')
        if (result._tag === 'Failure') {
            expect(result.failure).toBeInstanceOf(
                BillingMissingTaxIdentityError
            )
            const failure = result.failure as BillingMissingTaxIdentityError
            expect(failure.missingSetting).toBe(BILLING_BUYER_TAX_ID_SETTING)
            expect(result.failure.message).toContain('billing_account.tax_id')
        }
        expect(harness.upsertInvoiceArtifact).not.toHaveBeenCalled()
    })

    it('renders and stores a real PDF with both tax identities', async () => {
        const harness = makeService({ appConfig: sellerConfig })

        const pdf = await harness.run(harness.service.invoicePdf(INVOICE))
        const decoded = Buffer.from(pdf.contentBase64, 'base64')

        expect(pdf.mediaType).toBe('application/pdf')
        expect(decoded.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4')
        expect(decoded.toString('latin1')).toContain('SELLER-TAX-1')
        expect(decoded.toString('latin1')).toContain('BUYER-TAX-1')
        expect(pdf.byteLength).toBe(decoded.byteLength)
        expect(pdf.sha256).toMatch(/^[0-9a-f]{64}$/)
        expect(pdf.filename).toContain('INV-2026')
        expect(harness.upsertInvoiceArtifact).toHaveBeenCalledTimes(1)
        expect(ORG).toBeTruthy()
    })

    it('answers not-found for an artifact that was never generated', async () => {
        const { service, run } = makeService({ artifact: null })

        const result = await run(
            Effect.result(service.invoiceArtifact(INVOICE))
        )

        expect(result._tag).toBe('Failure')
        if (result._tag === 'Failure') {
            expect(result.failure).toBeInstanceOf(BillingNotFoundError)
            expect(result.failure.message).toContain('invoice PDF artifact')
        }
    })

    it('returns stored artifact metadata by invoice id', async () => {
        const { service, run } = makeService({
            artifact: invoiceArtifactRow(),
        })

        const artifact = await run(service.invoiceArtifact(INVOICE))

        expect(artifact.invoiceId).toBe(INVOICE)
        expect(artifact.filename).toBe('invoice-INV-2026-ABC123.pdf')
        expect(artifact.sha256).toHaveLength(64)
    })
})

describe('BillingSelfServeService.reconcile', () => {
    const explainedLine = () =>
        lineRow({
            amountMinor: 1_000_000,
            unitPriceMinor: 1_000_000,
            unitSize: 3600,
            quantity: 3600,
        })

    it('reconciles a usage line against the stored metering buckets', async () => {
        const { service, run } = makeService({ lines: [explainedLine()] })

        const result = await run(service.reconcile(INVOICE))

        expect(result.lines[0]?.status).toBe('explained')
        expect(result.lines[0]?.meteredQuantity).toBe(3600)
        expect(result.fullyReconciled).toBe(true)
    })

    it('never claims reconciliation when metering has no matching rows', async () => {
        const { service, run } = makeService({
            lines: [explainedLine()],
            buckets: [],
        })

        const result = await run(service.reconcile(INVOICE))

        expect(result.lines[0]?.status).toBe('unexplained')
        expect(result.lines[0]?.reason).toContain('no_matching_metering_rows')
        expect(result.fullyReconciled).toBe(false)
    })
})
