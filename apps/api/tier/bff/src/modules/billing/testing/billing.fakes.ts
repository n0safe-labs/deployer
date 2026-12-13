import { Effect } from 'effect'

import type {
    BillingAccountRow,
    BillingCheckoutSessionRow,
    BillingPaymentMethodRow,
    BillingPlanPriceRow,
    BillingSubscriptionRow,
    BillingWebhookEventRow,
} from '@deployer/schema/global/billing/account'
import type {
    BudgetAlertRow,
    BudgetRow,
    CostCentreAssignmentRow,
    CostCentreRow,
    PriceSheetRateRow,
    PriceSheetRow,
} from '@deployer/schema/global/billing/cost-allocation'
import type {
    BillingDunningAttemptRow,
    BillingInvoiceEventRow,
    BillingInvoiceLineRow,
    BillingInvoiceRow,
} from '@deployer/schema/global/billing/invoice'
import type { BillingInvoiceArtifactRow } from '@deployer/schema/global/billing/invoice-artifact'
import type { BillingPlanChangeRow } from '@deployer/schema/global/billing/plan-change'

import type { ServiceClientRegistry } from '@/clients/service-registry'

import type { StripeProviderShape } from '../providers/stripe.provider'
import type { BillingAccountRepositoryShape } from '../repositories/billing-account.repository'
import type { CostAllocationRepositoryShape } from '../repositories/cost-allocation.repository'
import type { InvoiceRepositoryShape } from '../repositories/invoice.repository'
import type { SelfServeRepositoryShape } from '../repositories/self-serve.repository'

/**
 * Test doubles for the billing specs.
 *
 * The repositories are ports with one method per query, so a spec overrides the
 * handful it exercises and every other method is a defect. That keeps a missing
 * stub loud (a test fails) instead of silently returning an empty list.
 */

const notStubbed = () =>
    Effect.die(new Error('repository method not stubbed by this spec'))

function stubbed<T>(): T {
    return notStubbed as unknown as T
}

export const PROJECT = '11111111-1111-4111-8111-111111111111'
export const OTHER_PROJECT = '33333333-3333-4333-8333-333333333333'
export const SERVICE = '22222222-2222-4222-8222-222222222222'
export const ACCOUNT = '44444444-4444-4444-8444-444444444444'
export const INVOICE = '55555555-5555-4555-8555-555555555555'
export const SUBSCRIPTION = '66666666-6666-4666-8666-666666666666'
export const CHECKOUT = '77777777-7777-4777-8777-777777777777'
export const ORG = '00000000-0000-0000-0000-000000000001'

const AT = new Date('2026-12-01T00:00:00.000Z')

export function priceSheetRow(
    overrides: Partial<PriceSheetRow> = {}
): PriceSheetRow {
    return {
        id: 'sheet-1',
        version: 1,
        name: 'Standard',
        currency: 'usd',
        status: 'active',
        effectiveFrom: AT,
        effectiveTo: null,
        createdBy: null,
        createdAt: AT,
        updatedAt: AT,
        ...overrides,
    }
}

export function rateRow(
    overrides: Partial<PriceSheetRateRow> = {}
): PriceSheetRateRow {
    return {
        id: 'rate-1',
        priceSheetId: 'sheet-1',
        metric: 'cpu_core_seconds',
        unit: 'core-hour',
        unitSize: 3600,
        priceMinor: 1_000_000,
        createdAt: AT,
        updatedAt: AT,
        ...overrides,
    }
}

export function costCentreRow(
    overrides: Partial<CostCentreRow> = {}
): CostCentreRow {
    return {
        id: 'centre-1',
        organizationId: ORG,
        name: 'Platform',
        code: 'PLAT',
        description: null,
        createdAt: AT,
        updatedAt: AT,
        ...overrides,
    }
}

export function assignmentRow(
    overrides: Partial<CostCentreAssignmentRow> = {}
): CostCentreAssignmentRow {
    return {
        id: 'assignment-1',
        organizationId: ORG,
        costCentreId: 'centre-1',
        projectId: PROJECT,
        environment: '*',
        createdAt: AT,
        updatedAt: AT,
        ...overrides,
    }
}

export function budgetRow(overrides: Partial<BudgetRow> = {}): BudgetRow {
    return {
        id: 'budget-1',
        organizationId: ORG,
        name: 'Monthly platform',
        scope: 'organization',
        projectId: null,
        costCentreId: null,
        environment: null,
        amountMinor: 10_000,
        currency: 'usd',
        period: 'monthly',
        thresholds: [50, 80, 100],
        notifyEmails: [],
        enabled: true,
        createdAt: AT,
        updatedAt: AT,
        ...overrides,
    }
}

export function budgetAlertRow(
    overrides: Partial<BudgetAlertRow> = {}
): BudgetAlertRow {
    return {
        id: 'alert-1',
        budgetId: 'budget-1',
        organizationId: ORG,
        periodStart: AT,
        periodEnd: new Date('2027-01-01T00:00:00.000Z'),
        thresholdPercent: 50,
        observedAmountMinor: 5_000,
        currency: 'usd',
        status: 'recorded',
        acknowledgedBy: null,
        acknowledgedAt: null,
        createdAt: AT,
        ...overrides,
    }
}

export function planPriceRow(
    overrides: Partial<BillingPlanPriceRow> = {}
): BillingPlanPriceRow {
    return {
        id: 'plan-price-1',
        planId: 'team',
        currency: 'usd',
        amountMinor: 4900,
        interval: 'month',
        active: true,
        createdAt: AT,
        updatedAt: AT,
        ...overrides,
    }
}

export function accountRow(
    overrides: Partial<BillingAccountRow> = {}
): BillingAccountRow {
    return {
        id: ACCOUNT,
        organizationId: ORG,
        displayName: 'Acme',
        billingEmail: 'billing@acme.test',
        currency: 'usd',
        status: 'active',
        provider: 'manual',
        providerCustomerId: null,
        taxId: null,
        taxRateBps: 0,
        taxExempt: false,
        address: {},
        metadata: {},
        createdAt: AT,
        updatedAt: AT,
        ...overrides,
    }
}

export function subscriptionRow(
    overrides: Partial<BillingSubscriptionRow> = {}
): BillingSubscriptionRow {
    return {
        id: SUBSCRIPTION,
        billingAccountId: ACCOUNT,
        organizationId: ORG,
        planId: 'team',
        status: 'incomplete',
        provider: 'manual',
        providerSubscriptionId: null,
        quantity: 1,
        currentPeriodStart: null,
        currentPeriodEnd: null,
        cancelAtPeriodEnd: false,
        canceledAt: null,
        trialEndsAt: null,
        createdAt: AT,
        updatedAt: AT,
        ...overrides,
    }
}

export function checkoutRow(
    overrides: Partial<BillingCheckoutSessionRow> = {}
): BillingCheckoutSessionRow {
    return {
        id: CHECKOUT,
        billingAccountId: ACCOUNT,
        organizationId: ORG,
        planId: 'team',
        provider: 'manual',
        providerSessionId: null,
        status: 'open',
        url: null,
        amountMinor: 4900,
        currency: 'usd',
        idempotencyKey: 'checkout-key-1',
        expiresAt: null,
        completedAt: null,
        metadata: {},
        createdAt: AT,
        updatedAt: AT,
        ...overrides,
    }
}

export function paymentMethodRow(
    overrides: Partial<BillingPaymentMethodRow> = {}
): BillingPaymentMethodRow {
    return {
        id: 'pm-1',
        billingAccountId: ACCOUNT,
        provider: 'stripe',
        providerPaymentMethodId: 'pm_1',
        type: 'card',
        brand: 'visa',
        last4: '4242',
        expMonth: 12,
        expYear: 2030,
        isDefault: false,
        createdAt: AT,
        updatedAt: AT,
        ...overrides,
    }
}

export function webhookEventRow(
    overrides: Partial<BillingWebhookEventRow> = {}
): BillingWebhookEventRow {
    return {
        id: 'webhook-1',
        provider: 'stripe',
        providerEventId: 'evt_1',
        eventType: 'checkout.session.completed',
        payload: {},
        signatureVerified: true,
        status: 'received',
        error: null,
        receivedAt: AT,
        processedAt: null,
        ...overrides,
    }
}

export function invoiceRow(
    overrides: Partial<BillingInvoiceRow> = {}
): BillingInvoiceRow {
    return {
        id: INVOICE,
        organizationId: ORG,
        billingAccountId: ACCOUNT,
        number: 'INV-2026-ABC123',
        status: 'draft',
        currency: 'usd',
        subtotalMinor: 1000,
        taxMinor: 0,
        totalMinor: 1000,
        amountPaidMinor: 0,
        amountDueMinor: 1000,
        taxRateBps: 0,
        taxBehavior: 'exclusive',
        taxReverseCharge: false,
        periodStart: AT,
        periodEnd: new Date('2027-01-01T00:00:00.000Z'),
        issuedAt: null,
        dueAt: null,
        paidAt: null,
        voidedAt: null,
        provider: 'manual',
        providerInvoiceId: null,
        priceSheetId: null,
        notes: null,
        createdAt: AT,
        updatedAt: AT,
        ...overrides,
    }
}

export function lineRow(
    overrides: Partial<BillingInvoiceLineRow> = {}
): BillingInvoiceLineRow {
    return {
        id: 'line-1',
        invoiceId: INVOICE,
        kind: 'usage',
        description: 'Platform / production · CPU',
        metric: 'cpu_core_seconds',
        quantity: 3600,
        unit: 'core-hour',
        unitSize: 3600,
        unitPriceMinor: 1_000_000,
        amountMinor: 1000,
        currency: 'usd',
        projectId: PROJECT,
        environment: 'production',
        costCentreId: null,
        priceSheetId: 'sheet-1',
        priceSheetRateId: 'rate-1',
        createdAt: AT,
        ...overrides,
    }
}

export function eventRow(
    overrides: Partial<BillingInvoiceEventRow> = {}
): BillingInvoiceEventRow {
    return {
        id: 1,
        invoiceId: INVOICE,
        fromStatus: null,
        toStatus: 'draft',
        actor: 'system',
        reason: 'Draft created.',
        createdAt: AT,
        ...overrides,
    }
}

export function dunningRow(
    overrides: Partial<BillingDunningAttemptRow> = {}
): BillingDunningAttemptRow {
    return {
        id: 'dunning-1',
        invoiceId: INVOICE,
        attemptNumber: 1,
        status: 'scheduled',
        scheduledFor: new Date('2027-01-01T00:00:00.000Z'),
        attemptedAt: null,
        nextRetryAt: null,
        error: null,
        providerErrorCode: null,
        createdAt: AT,
        ...overrides,
    }
}

export function planChangeRow(
    overrides: Partial<BillingPlanChangeRow> = {}
): BillingPlanChangeRow {
    return {
        id: 'plan-change-1',
        organizationId: ORG,
        billingAccountId: ACCOUNT,
        fromPlanId: 'team',
        toPlanId: 'enterprise',
        fromSeats: 1,
        toSeats: 5,
        proratedChargeMinor: 1234,
        currency: 'usd',
        effectiveAt: AT,
        provider: 'manual',
        auditRef: '42',
        actorUserId: 'user-1',
        actorLabel: 'Ada',
        createdAt: AT,
        ...overrides,
    }
}

export function invoiceArtifactRow(
    overrides: Partial<BillingInvoiceArtifactRow> = {}
): BillingInvoiceArtifactRow {
    return {
        id: 'artifact-1',
        organizationId: ORG,
        billingAccountId: ACCOUNT,
        invoiceId: INVOICE,
        number: 'INV-2026-ABC123',
        filename: 'invoice-INV-2026-ABC123.pdf',
        mediaType: 'application/pdf',
        byteLength: 2048,
        sha256: 'a'.repeat(64),
        content: Buffer.from('%PDF-1.4 fake'),
        sellerTaxId: 'SELLER-TAX-1',
        buyerTaxId: 'BUYER-TAX-1',
        createdAt: AT,
        updatedAt: AT,
        ...overrides,
    }
}

export function fakeSelfServe(
    overrides: Partial<SelfServeRepositoryShape> = {}
): SelfServeRepositoryShape {
    return {
        findPlanLimits: stubbed(),
        listPlanChanges: stubbed(),
        insertPlanChange: stubbed(),
        findAppConfigValue: stubbed(),
        findInvoiceArtifactByInvoiceId: stubbed(),
        upsertInvoiceArtifact: stubbed(),
        ...overrides,
    }
}

export function fakeCostAllocation(
    overrides: Partial<CostAllocationRepositoryShape> = {}
): CostAllocationRepositoryShape {
    return {
        listPriceSheets: stubbed(),
        findPriceSheet: stubbed(),
        findActivePriceSheet: stubbed(),
        maxPriceSheetVersion: stubbed(),
        insertPriceSheet: stubbed(),
        updatePriceSheet: stubbed(),
        setPriceSheetStatus: stubbed(),
        activatePriceSheet: stubbed(),
        listCostCentres: stubbed(),
        findCostCentre: stubbed(),
        findCostCentreByCode: stubbed(),
        insertCostCentre: stubbed(),
        updateCostCentre: stubbed(),
        deleteCostCentre: stubbed(),
        listAssignments: stubbed(),
        listAssignmentsForCentre: stubbed(),
        findAssignment: stubbed(),
        findAssignmentByProjectEnvironment: stubbed(),
        upsertAssignment: stubbed(),
        deleteAssignment: stubbed(),
        listBudgets: stubbed(),
        findBudget: stubbed(),
        findBudgetByName: stubbed(),
        insertBudget: stubbed(),
        updateBudget: stubbed(),
        deleteBudget: stubbed(),
        budgetsForCostCentre: stubbed(),
        listAlertsForPeriod: stubbed(),
        listAlertsSince: stubbed(),
        recordBudgetAlert: stubbed(),
        listPlanPrices: stubbed(),
        findPlanPrice: stubbed(),
        upsertPlanPrice: stubbed(),
        ...overrides,
    }
}

export function fakeAccounts(
    overrides: Partial<BillingAccountRepositoryShape> = {}
): BillingAccountRepositoryShape {
    return {
        findAccount: stubbed(),
        findAccountById: stubbed(),
        findAccountByProviderCustomerId: stubbed(),
        insertAccount: stubbed(),
        updateAccount: stubbed(),
        updateAccountById: stubbed(),
        listPaymentMethods: stubbed(),
        findPaymentMethodByProviderRef: stubbed(),
        insertPaymentMethod: stubbed(),
        updatePaymentMethod: stubbed(),
        deletePaymentMethodByProviderRef: stubbed(),
        findCurrentSubscription: stubbed(),
        findLatestSubscription: stubbed(),
        findCurrentSubscriptionForAccount: stubbed(),
        findSubscriptionByProviderId: stubbed(),
        insertSubscription: stubbed(),
        updateSubscription: stubbed(),
        findCheckoutById: stubbed(),
        findCheckoutByIdempotencyKey: stubbed(),
        findCheckoutByProviderSessionId: stubbed(),
        insertCheckout: stubbed(),
        updateCheckout: stubbed(),
        insertWebhookEvent: stubbed(),
        findWebhookEvent: stubbed(),
        markWebhookEvent: stubbed(),
        ...overrides,
    }
}

export function fakeInvoices(
    overrides: Partial<InvoiceRepositoryShape> = {}
): InvoiceRepositoryShape {
    return {
        listInvoices: stubbed(),
        findInvoice: stubbed(),
        findLiveInvoiceForPeriod: stubbed(),
        findInvoiceByProviderId: stubbed(),
        insertInvoiceWithLines: stubbed(),
        updateInvoice: stubbed(),
        listLines: stubbed(),
        listEvents: stubbed(),
        insertEvent: stubbed(),
        listDunning: stubbed(),
        nextDunningAttemptNumber: stubbed(),
        insertDunning: stubbed(),
        updateDunning: stubbed(),
        ...overrides,
    }
}

export function fakeStripe(
    overrides: Partial<StripeProviderShape> = {}
): StripeProviderShape {
    return {
        status: () => ({
            provider: 'stripe',
            configured: false,
            reason: 'STRIPE_SECRET_KEY is not set.',
        }),
        verifyWebhook: () => ({ ok: true }),
        createCheckoutSession: stubbed(),
        cancelSubscription: stubbed(),
        changeSubscription: stubbed(),
        payInvoice: stubbed(),
        ...overrides,
    }
}

export type FakeClientsOptions = {
    readonly runtime?: unknown
    readonly runtimeError?: unknown
    readonly projects?: unknown
    readonly projectError?: unknown
}

export function fakeClients(
    options: FakeClientsOptions = {}
): Pick<ServiceClientRegistry, 'effectFor'> {
    const runtimeGet = () =>
        options.runtimeError === undefined
            ? Effect.succeed(options.runtime ?? meteringRead())
            : Effect.fail(options.runtimeError)
    const projectList = () =>
        options.projectError === undefined
            ? Effect.succeed(options.projects ?? projectPage())
            : Effect.fail(options.projectError)
    return {
        effectFor: (name: string) =>
            name === 'runtime'
                ? ({ get: runtimeGet } as never)
                : ({ list: projectList } as never),
    }
}

export function meteringRead(overrides: Record<string, unknown> = {}): unknown {
    return {
        range: '30d',
        resolution: 'day',
        buckets: [],
        totals: {
            cpuHours: 0,
            memoryGibHours: 0,
            egressBytes: 0,
            storageBytes: null,
            runningReplicas: null,
            reclaimedBytes: 0,
        },
        sampleCount: 0,
        generatedAt: '2026-12-09T00:00:00.000Z',
        ...overrides,
    }
}

export function projectPage(
    projects: readonly { id: string; name: string }[] = [
        { id: PROJECT, name: 'Platform' },
    ]
): unknown {
    return {
        data: projects.map((project) => ({
            id: project.id,
            name: project.name,
            ownerId: 'user-1',
            planId: 'free',
            plan: {
                id: 'free',
                name: 'Free',
                description: null,
                entitlements: {
                    seats: 50,
                    projects: 100,
                    services: 20,
                    concurrency: 3,
                    deploysPerMonth: 1000,
                    storageBytes: 10 * 1024 ** 3,
                },
            },
            usage: { deploymentsThisMonth: 0, liveDeployments: 0 },
            archivedAt: null,
            settings: {},
            _count: { services: 0, members: 1 },
        })),
        meta: { total: projects.length, limit: 100, offset: 0 },
    }
}

export function meteringBucket(
    overrides: Record<string, unknown> = {}
): unknown {
    return {
        resolution: 'day',
        bucketStart: '2026-12-02T00:00:00.000Z',
        bucketEnd: '2026-12-03T00:00:00.000Z',
        projectId: PROJECT,
        projectName: 'Platform',
        serviceId: SERVICE,
        serviceName: 'api',
        environment: 'production',
        cpuCoreSeconds: 3600,
        memoryByteSeconds: 0,
        networkRxBytes: 0,
        networkTxBytes: 0,
        blockReadBytes: 0,
        blockWriteBytes: 0,
        runningReplicasMax: 1,
        sampleCount: 60,
        storageBytesMax: 0,
        ...overrides,
    }
}
