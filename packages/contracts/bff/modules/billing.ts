import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Billing — the tenant's FinOps surface.
 *
 * ── WHAT THIS COVERS ───────────────────────────────────────────────────────
 * Price sheets and rates, cost centres and their project assignments, budgets
 * and their threshold alerts, usage showback, plan prices, the tenant's billing
 * account/payment methods/subscription, checkout hand-offs, and invoices with
 * their dunning attempts.
 *
 * ── WHY MONEY IS AN INTEGER AND NULL IS NOT ZERO ───────────────────────────
 * Every amount is an integer in minor units (cents). A `null` cost means "no
 * price sheet could value this figure", not "it was free"; the showback report
 * carries `notChecked`/`denied` beside the lines so a missing leg is named
 * rather than drawn as a healthy zero.
 *
 * ── WHY EVERY SYMBOL IS PREFIXED `billing` ─────────────────────────────────
 * `index.ts` re-exports this module with `export *`; the prefix keeps the
 * dashboard barrel unambiguous.
 *
 * The router prefix is `/billing`; each procedure path is relative to it, the
 * same way `backups`/`secrets-providers` declare their paths.
 */

// ─── Currency and the metered dimensions ────────────────────────────────────

/** Lowercase ISO-4217. The database has the same CHECK. */
export const billingCurrencySchema = z.string().regex(/^[a-z]{3}$/)
export type BillingCurrency = z.output<typeof billingCurrencySchema>

/**
 * Minor-unit exponents for the currencies this product quotes. A currency that
 * is absent from this map is treated as having 2 decimals (the ISO default),
 * which is why the type is an open record rather than a closed object.
 */
export const BILLING_CURRENCY_EXPONENTS: Readonly<Record<string, number>> = {
    usd: 2,
    eur: 2,
    gbp: 2,
    cad: 2,
    aud: 2,
    chf: 2,
    jpy: 0,
    kwd: 3,
    bhd: 3,
}

export const billingCurrencyListSchema = z.array(billingCurrencySchema)
export type BillingCurrencyList = z.output<typeof billingCurrencyListSchema>

/** The four measured dimensions a price sheet may price. */
export const billingMetricSchema = z.enum([
    'cpu_core_seconds',
    'memory_byte_seconds',
    'egress_bytes',
    'storage_byte_seconds',
])
export type BillingMetric = z.output<typeof billingMetricSchema>

// ─── Price sheets ───────────────────────────────────────────────────────────

export const billingPriceSheetStatusSchema = z.enum([
    'draft',
    'active',
    'archived',
])
export type BillingPriceSheetStatus = z.output<
    typeof billingPriceSheetStatusSchema
>

/** One rate inside a sheet: price per `unitSize` base units of `metric`. */
export const billingRateSchema = z.object({
    metric: billingMetricSchema,
    /** Display label (`core-hour`, `GiB`, `GB`); not used in arithmetic. */
    unit: z.string().min(1),
    /** Denominator the raw metric is divided by before the price applies. */
    unitSize: z.int().positive(),
    /** Price of one `unit`, in minor units. */
    priceMinor: z.int().nonnegative(),
})
export type BillingRate = z.output<typeof billingRateSchema>

export const billingPriceSheetSchema = z.object({
    id: z.uuid(),
    version: z.int().positive(),
    name: z.string(),
    currency: billingCurrencySchema,
    status: billingPriceSheetStatusSchema,
    effectiveFrom: z.string(),
    effectiveTo: z.string().nullable(),
    rates: z.array(billingRateSchema),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type BillingPriceSheet = z.output<typeof billingPriceSheetSchema>

export const billingPriceSheetListSchema = z.object({
    priceSheets: z.array(billingPriceSheetSchema),
    total: z.int().nonnegative(),
})
export type BillingPriceSheetList = z.output<typeof billingPriceSheetListSchema>

// ─── Cost centres ───────────────────────────────────────────────────────────

/** One project (optionally one environment) attributed to a cost centre. */
export const billingCostCentreAssignmentSchema = z.object({
    id: z.uuid(),
    projectId: z.uuid(),
    /** `'*'` means every environment of the project. */
    environment: z.string(),
    createdAt: z.string(),
})
export type BillingCostCentreAssignment = z.output<
    typeof billingCostCentreAssignmentSchema
>

export const billingCostCentreSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    code: z.string(),
    description: z.string().nullable(),
    assignments: z.array(billingCostCentreAssignmentSchema),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type BillingCostCentre = z.output<typeof billingCostCentreSchema>

export const billingCostCentreListSchema = z.object({
    costCentres: z.array(billingCostCentreSchema),
    total: z.int().nonnegative(),
})
export type BillingCostCentreList = z.output<typeof billingCostCentreListSchema>

// ─── Budgets and alerts ─────────────────────────────────────────────────────

export const billingBudgetScopeSchema = z.enum([
    'organization',
    'project',
    'cost_centre',
])
export type BillingBudgetScope = z.output<typeof billingBudgetScopeSchema>

export const billingBudgetPeriodSchema = z.enum([
    'monthly',
    'quarterly',
    'annual',
])
export type BillingBudgetPeriod = z.output<typeof billingBudgetPeriodSchema>

export const billingBudgetSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    scope: billingBudgetScopeSchema,
    projectId: z.uuid().nullable(),
    costCentreId: z.uuid().nullable(),
    environment: z.string().nullable(),
    amountMinor: z.int().nonnegative(),
    currency: billingCurrencySchema,
    period: billingBudgetPeriodSchema,
    /** Percentages of `amountMinor` that trigger an alert. */
    thresholds: z.array(z.int().min(1).max(100)),
    notifyEmails: z.array(z.string()),
    enabled: z.boolean(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type BillingBudget = z.output<typeof billingBudgetSchema>

export const billingBudgetAlertSchema = z.object({
    id: z.uuid(),
    budgetId: z.uuid(),
    periodStart: z.string(),
    periodEnd: z.string(),
    thresholdPercent: z.int().min(1).max(100),
    observedAmountMinor: z.int().nonnegative(),
    currency: billingCurrencySchema,
    status: z.enum(['recorded', 'acknowledged']),
    createdAt: z.string(),
})
export type BillingBudgetAlert = z.output<typeof billingBudgetAlertSchema>

/** How a budget is doing in the selected window. */
export const billingBudgetStateSchema = z.enum([
    'under',
    'warning',
    'exceeded',
    'not_checked',
])
export type BillingBudgetState = z.output<typeof billingBudgetStateSchema>

export const billingBudgetStatusSchema = z.object({
    budget: billingBudgetSchema,
    periodStart: z.string(),
    periodEnd: z.string(),
    /** Null when no showback leg answered; never a fabricated zero. */
    observedAmountMinor: z.int().nullable(),
    /** Observed ÷ amount in basis points; null when not checked. */
    utilizationBps: z.int().nullable(),
    state: billingBudgetStateSchema,
    alerts: z.array(billingBudgetAlertSchema),
    notChecked: z.boolean(),
    /** Why the evaluation could not complete, when it could not. */
    reason: z.string().nullable(),
})
export type BillingBudgetStatus = z.output<typeof billingBudgetStatusSchema>

export const billingBudgetListSchema = z.object({
    budgets: z.array(billingBudgetSchema),
    total: z.int().nonnegative(),
})
export type BillingBudgetList = z.output<typeof billingBudgetListSchema>

export const billingBudgetStatusListSchema = z.object({
    statuses: z.array(billingBudgetStatusSchema),
    generatedAt: z.string(),
})
export type BillingBudgetStatusList = z.output<
    typeof billingBudgetStatusListSchema
>

export const billingBudgetAlertListSchema = z.object({
    alerts: z.array(billingBudgetAlertSchema),
    total: z.int().nonnegative(),
})
export type BillingBudgetAlertList = z.output<
    typeof billingBudgetAlertListSchema
>

// ─── Showback ───────────────────────────────────────────────────────────────

export const billingShowbackLineSchema = z.object({
    /** Stable group key (project id, cost-centre code, environment slug). */
    key: z.string(),
    label: z.string(),
    projectId: z.uuid().nullable(),
    projectName: z.string().nullable(),
    environment: z.string().nullable(),
    costCentreId: z.uuid().nullable(),
    costCentreCode: z.string().nullable(),
    cpuCoreSeconds: z.number(),
    memoryByteSeconds: z.number(),
    egressBytes: z.number(),
    storageByteSeconds: z.number().nullable(),
    /** Null when no active price sheet values this dimension. */
    cpuCostMinor: z.int().nullable(),
    memoryCostMinor: z.int().nullable(),
    egressCostMinor: z.int().nullable(),
    storageCostMinor: z.int().nullable(),
    totalCostMinor: z.int().nullable(),
    sampleCount: z.int().nonnegative(),
    notChecked: z.boolean(),
    /** Named reasons a cost is null; empty when every leg answered. */
    reasons: z.array(z.string()),
})
export type BillingShowbackLine = z.output<typeof billingShowbackLineSchema>

export const billingShowbackReportSchema = z.object({
    range: z.enum(['7d', '30d', '90d']),
    groupBy: z.enum(['project', 'cost_centre', 'environment']),
    periodStart: z.string(),
    periodEnd: z.string(),
    currency: billingCurrencySchema,
    /** The sheet the costs were valued with; null when none applied. */
    priceSheet: billingPriceSheetSchema.nullable(),
    lines: z.array(billingShowbackLineSchema),
    totals: z.object({
        cpuCostMinor: z.int().nullable(),
        memoryCostMinor: z.int().nullable(),
        egressCostMinor: z.int().nullable(),
        storageCostMinor: z.int().nullable(),
        totalCostMinor: z.int().nullable(),
    }),
    /** False when at least one leg failed or was denied. */
    complete: z.boolean(),
    /** Sources that did not answer: their figures stay null. */
    notChecked: z.array(z.string()),
    /** Sources this caller may not read. */
    denied: z.array(z.string()),
    generatedAt: z.string(),
})
export type BillingShowbackReport = z.output<typeof billingShowbackReportSchema>

/** A downloadable artifact (CSV export). */
export const billingFileSchema = z.object({
    filename: z.string(),
    mediaType: z.string(),
    text: z.string(),
})
export type BillingFile = z.output<typeof billingFileSchema>

// ─── Plans, accounts and subscriptions ──────────────────────────────────────

export const billingProviderSchema = z.enum(['manual', 'stripe'])
export type BillingProvider = z.output<typeof billingProviderSchema>

/** Whether a provider is configured; `manual` needs no credentials. */
export const billingProviderStatusSchema = z.object({
    provider: billingProviderSchema,
    configured: z.boolean(),
    reason: z.string(),
})
export type BillingProviderStatus = z.output<typeof billingProviderStatusSchema>

export const billingPlanIntervalSchema = z.enum(['month', 'year'])
export type BillingPlanInterval = z.output<typeof billingPlanIntervalSchema>

export const billingPlanPriceSchema = z.object({
    planId: z.string(),
    currency: billingCurrencySchema,
    amountMinor: z.int().nonnegative(),
    interval: billingPlanIntervalSchema,
})
export type BillingPlanPrice = z.output<typeof billingPlanPriceSchema>

export const billingPlanSchema = z.object({
    id: z.string(),
    name: z.string(),
    prices: z.array(billingPlanPriceSchema),
})
export type BillingPlan = z.output<typeof billingPlanSchema>

export const billingAccountStatusSchema = z.enum([
    'active',
    'suspended',
    'closed',
])
export type BillingAccountStatus = z.output<typeof billingAccountStatusSchema>

export const billingAccountSchema = z.object({
    id: z.uuid(),
    displayName: z.string(),
    billingEmail: z.string().nullable(),
    currency: billingCurrencySchema,
    status: billingAccountStatusSchema,
    provider: billingProviderSchema,
    taxId: z.string().nullable(),
    taxRateBps: z.int().min(0).max(10000),
    taxExempt: z.boolean(),
    address: z.record(z.string(), z.unknown()),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type BillingAccount = z.output<typeof billingAccountSchema>

export const billingPaymentMethodTypeSchema = z.enum([
    'card',
    'bank_transfer',
    'manual',
])
export type BillingPaymentMethodType = z.output<
    typeof billingPaymentMethodTypeSchema
>

export const billingPaymentMethodSchema = z.object({
    id: z.uuid(),
    provider: billingProviderSchema,
    type: billingPaymentMethodTypeSchema,
    brand: z.string().nullable(),
    last4: z.string().nullable(),
    expMonth: z.int().nullable(),
    expYear: z.int().nullable(),
    isDefault: z.boolean(),
})
export type BillingPaymentMethod = z.output<typeof billingPaymentMethodSchema>

export const billingPaymentMethodListSchema = z.object({
    paymentMethods: z.array(billingPaymentMethodSchema),
    total: z.int().nonnegative(),
})
export type BillingPaymentMethodList = z.output<
    typeof billingPaymentMethodListSchema
>

export const billingSubscriptionStatusSchema = z.enum([
    'incomplete',
    'trialing',
    'active',
    'past_due',
    'unpaid',
    'paused',
    'canceled',
])
export type BillingSubscriptionStatus = z.output<
    typeof billingSubscriptionStatusSchema
>

export const billingSubscriptionSchema = z.object({
    id: z.uuid(),
    planId: z.string(),
    planName: z.string(),
    status: billingSubscriptionStatusSchema,
    provider: billingProviderSchema,
    currentPeriodStart: z.string().nullable(),
    currentPeriodEnd: z.string().nullable(),
    cancelAtPeriodEnd: z.boolean(),
    canceledAt: z.string().nullable(),
    trialEndsAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type BillingSubscription = z.output<typeof billingSubscriptionSchema>

export const billingCheckoutStatusSchema = z.enum([
    'open',
    'completed',
    'expired',
    'canceled',
    'failed',
])
export type BillingCheckoutStatus = z.output<typeof billingCheckoutStatusSchema>

export const billingCheckoutSessionSchema = z.object({
    id: z.uuid(),
    planId: z.string(),
    provider: billingProviderSchema,
    status: billingCheckoutStatusSchema,
    /** The hosted checkout URL; null in `manual` mode. */
    url: z.string().nullable(),
    amountMinor: z.int().nullable(),
    currency: billingCurrencySchema,
    /** True when the operator completes the change by hand. */
    manual: z.boolean(),
    /** What the operator must do for a manual checkout. */
    instructions: z.string().nullable(),
    expiresAt: z.string().nullable(),
    createdAt: z.string(),
})
export type BillingCheckoutSession = z.output<
    typeof billingCheckoutSessionSchema
>

// ─── Invoices and dunning ───────────────────────────────────────────────────

export const billingInvoiceStatusSchema = z.enum([
    'draft',
    'open',
    'past_due',
    'paid',
    'void',
    'uncollectible',
])
export type BillingInvoiceStatus = z.output<typeof billingInvoiceStatusSchema>

export const billingInvoiceLineKindSchema = z.enum([
    'usage',
    'subscription',
    'adjustment',
    'tax',
])
export type BillingInvoiceLineKind = z.output<
    typeof billingInvoiceLineKindSchema
>

export const billingInvoiceLineSchema = z.object({
    id: z.uuid(),
    kind: billingInvoiceLineKindSchema,
    description: z.string(),
    metric: billingMetricSchema.nullable(),
    /** Fractional measured quantity; the amount is the rounded product. */
    quantity: z.number().nonnegative(),
    unit: z.string().nullable(),
    unitSize: z.int().nullable(),
    unitPriceMinor: z.int().nullable(),
    amountMinor: z.int().nonnegative(),
    currency: billingCurrencySchema,
    projectId: z.uuid().nullable(),
    environment: z.string().nullable(),
    costCentreId: z.uuid().nullable(),
})
export type BillingInvoiceLine = z.output<typeof billingInvoiceLineSchema>

export const billingInvoiceActorSchema = z.enum(['manual', 'webhook', 'system'])
export type BillingInvoiceActor = z.output<typeof billingInvoiceActorSchema>

export const billingInvoiceEventSchema = z.object({
    id: z.int(),
    fromStatus: z.string().nullable(),
    toStatus: z.string(),
    actor: billingInvoiceActorSchema,
    reason: z.string().nullable(),
    createdAt: z.string(),
})
export type BillingInvoiceEvent = z.output<typeof billingInvoiceEventSchema>

export const billingDunningStatusSchema = z.enum([
    'scheduled',
    'attempted',
    'succeeded',
    'failed',
    'skipped',
])
export type BillingDunningStatus = z.output<typeof billingDunningStatusSchema>

export const billingDunningAttemptSchema = z.object({
    id: z.uuid(),
    attemptNumber: z.int().positive(),
    status: billingDunningStatusSchema,
    scheduledFor: z.string().nullable(),
    attemptedAt: z.string().nullable(),
    nextRetryAt: z.string().nullable(),
    error: z.string().nullable(),
})
export type BillingDunningAttempt = z.output<typeof billingDunningAttemptSchema>

export const billingInvoiceSchema = z.object({
    id: z.uuid(),
    number: z.string(),
    status: billingInvoiceStatusSchema,
    currency: billingCurrencySchema,
    subtotalMinor: z.int().nonnegative(),
    taxMinor: z.int().nonnegative(),
    totalMinor: z.int().nonnegative(),
    amountPaidMinor: z.int().nonnegative(),
    amountDueMinor: z.int().nonnegative(),
    taxRateBps: z.int().min(0).max(10000),
    taxBehavior: z.enum(['exclusive', 'inclusive']),
    taxReverseCharge: z.boolean(),
    periodStart: z.string(),
    periodEnd: z.string(),
    issuedAt: z.string().nullable(),
    dueAt: z.string().nullable(),
    paidAt: z.string().nullable(),
    voidedAt: z.string().nullable(),
    provider: billingProviderSchema,
    notes: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type BillingInvoice = z.output<typeof billingInvoiceSchema>

export const billingInvoiceDetailSchema = billingInvoiceSchema.extend({
    lines: z.array(billingInvoiceLineSchema),
    events: z.array(billingInvoiceEventSchema),
    dunning: z.array(billingDunningAttemptSchema),
})
export type BillingInvoiceDetail = z.output<typeof billingInvoiceDetailSchema>

export const billingInvoicePreviewSchema = z.object({
    currency: billingCurrencySchema,
    periodStart: z.string(),
    periodEnd: z.string(),
    subtotalMinor: z.int().nonnegative(),
    taxMinor: z.int().nonnegative(),
    totalMinor: z.int().nonnegative(),
    taxRateBps: z.int().min(0).max(10000),
    lines: z.array(billingInvoiceLineSchema),
    notChecked: z.array(z.string()),
    complete: z.boolean(),
})
export type BillingInvoicePreview = z.output<typeof billingInvoicePreviewSchema>

export const billingInvoiceListSchema = z.object({
    invoices: z.array(billingInvoiceSchema),
    total: z.int().nonnegative(),
})
export type BillingInvoiceList = z.output<typeof billingInvoiceListSchema>

/**
 * The discovery payload: the tenant's currency, the accepted currencies, the
 * provider configuration and the sellable plans. It is the one call a billing
 * screen makes before it can render any other action.
 */
export const billingMetaSchema = z.object({
    currency: billingCurrencySchema,
    currencies: billingCurrencyListSchema,
    providers: z.array(billingProviderStatusSchema),
    plans: z.array(billingPlanSchema),
})
export type BillingMeta = z.output<typeof billingMetaSchema>

// ─── Inputs ─────────────────────────────────────────────────────────────────

export const billingPriceSheetListQuerySchema = z.object({
    status: billingPriceSheetStatusSchema.optional(),
    currency: billingCurrencySchema.optional(),
})

export const billingPriceSheetCreateInputSchema = z.object({
    version: z.int().positive(),
    name: z.string().min(1),
    currency: billingCurrencySchema,
    effectiveFrom: z.string().optional(),
    effectiveTo: z.string().nullable().optional(),
    rates: z.array(billingRateSchema).min(1),
})
export type BillingPriceSheetCreateInput = z.output<
    typeof billingPriceSheetCreateInputSchema
>

export const billingPriceSheetUpdateInputSchema = z.object({
    id: z.uuid(),
    name: z.string().min(1).optional(),
    effectiveFrom: z.string().optional(),
    effectiveTo: z.string().nullable().optional(),
})
export type BillingPriceSheetUpdateInput = z.output<
    typeof billingPriceSheetUpdateInputSchema
>

export const billingPriceSheetIdInputSchema = z.object({
    id: z.uuid(),
})
export type BillingPriceSheetIdInput = z.output<
    typeof billingPriceSheetIdInputSchema
>

export const billingCostCentreCreateInputSchema = z.object({
    name: z.string().min(1),
    code: z.string().min(1),
    description: z.string().optional(),
})
export type BillingCostCentreCreateInput = z.output<
    typeof billingCostCentreCreateInputSchema
>

export const billingCostCentreUpdateInputSchema = z.object({
    id: z.uuid(),
    name: z.string().min(1).optional(),
    code: z.string().min(1).optional(),
    description: z.string().nullable().optional(),
})
export type BillingCostCentreUpdateInput = z.output<
    typeof billingCostCentreUpdateInputSchema
>

export const billingCostCentreIdInputSchema = z.object({
    id: z.uuid(),
})
export type BillingCostCentreIdInput = z.output<
    typeof billingCostCentreIdInputSchema
>

export const billingCostCentreAssignInputSchema = z.object({
    costCentreId: z.uuid(),
    projectId: z.uuid(),
    /** Omit (or `'*'`) to cover every environment. */
    environment: z.string().optional(),
})
export type BillingCostCentreAssignInput = z.output<
    typeof billingCostCentreAssignInputSchema
>

export const billingCostCentreUnassignInputSchema = z.object({
    assignmentId: z.uuid(),
})
export type BillingCostCentreUnassignInput = z.output<
    typeof billingCostCentreUnassignInputSchema
>

export const billingBudgetCreateInputSchema = z.object({
    name: z.string().min(1),
    scope: billingBudgetScopeSchema,
    projectId: z.uuid().optional(),
    costCentreId: z.uuid().optional(),
    environment: z.string().optional(),
    amountMinor: z.int().nonnegative(),
    currency: billingCurrencySchema,
    period: billingBudgetPeriodSchema.default('monthly'),
    thresholds: z.array(z.int().min(1).max(100)).optional(),
    notifyEmails: z.array(z.email()).optional(),
})
export type BillingBudgetCreateInput = z.output<
    typeof billingBudgetCreateInputSchema
>

export const billingBudgetUpdateInputSchema = z.object({
    id: z.uuid(),
    name: z.string().min(1).optional(),
    environment: z.string().nullable().optional(),
    amountMinor: z.int().nonnegative().optional(),
    currency: billingCurrencySchema.optional(),
    period: billingBudgetPeriodSchema.optional(),
    thresholds: z.array(z.int().min(1).max(100)).optional(),
    notifyEmails: z.array(z.email()).optional(),
    enabled: z.boolean().optional(),
})
export type BillingBudgetUpdateInput = z.output<
    typeof billingBudgetUpdateInputSchema
>

export const billingBudgetIdInputSchema = z.object({
    id: z.uuid(),
})
export type BillingBudgetIdInput = z.output<typeof billingBudgetIdInputSchema>

export const billingBudgetRangeQuerySchema = z.object({
    range: z.enum(['7d', '30d', '90d']).default('30d'),
})
export type BillingBudgetRangeQuery = z.output<
    typeof billingBudgetRangeQuerySchema
>

export const billingBudgetEvaluateInputSchema = billingBudgetRangeQuerySchema
export type BillingBudgetEvaluateInput = z.output<
    typeof billingBudgetEvaluateInputSchema
>

export const billingShowbackQuerySchema = z.object({
    range: z.enum(['7d', '30d', '90d']).default('30d'),
    groupBy: z
        .enum(['project', 'cost_centre', 'environment'])
        .default('project'),
})
export type BillingShowbackQuery = z.output<typeof billingShowbackQuerySchema>

export const billingShowbackExportInputSchema = billingShowbackQuerySchema
export type BillingShowbackExportInput = z.output<
    typeof billingShowbackExportInputSchema
>

export const billingPlanPriceInputSchema = z.object({
    planId: z.string().min(1),
    currency: billingCurrencySchema,
    amountMinor: z.int().nonnegative(),
    interval: billingPlanIntervalSchema,
})
export type BillingPlanPriceInput = z.output<typeof billingPlanPriceInputSchema>

export const billingAccountCreateInputSchema = z.object({
    displayName: z.string().min(1),
    billingEmail: z.email().optional(),
    currency: billingCurrencySchema.default('usd'),
    provider: billingProviderSchema.optional(),
    taxId: z.string().nullable().optional(),
    taxRateBps: z.int().min(0).max(10000).optional(),
    taxExempt: z.boolean().optional(),
    address: z.record(z.string(), z.unknown()).optional(),
})
export type BillingAccountCreateInput = z.output<
    typeof billingAccountCreateInputSchema
>

export const billingAccountUpdateInputSchema = z.object({
    displayName: z.string().min(1).optional(),
    billingEmail: z.email().nullable().optional(),
    currency: billingCurrencySchema.optional(),
    taxId: z.string().nullable().optional(),
    taxRateBps: z.int().min(0).max(10000).optional(),
    taxExempt: z.boolean().optional(),
    address: z.record(z.string(), z.unknown()).optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
})
export type BillingAccountUpdateInput = z.output<
    typeof billingAccountUpdateInputSchema
>

export const billingSubscriptionPlanInputSchema = z.object({
    planId: z.string().min(1),
})
export type BillingSubscriptionPlanInput = z.output<
    typeof billingSubscriptionPlanInputSchema
>

export const billingSubscriptionCancelInputSchema = z.object({
    atPeriodEnd: z.boolean(),
})
export type BillingSubscriptionCancelInput = z.output<
    typeof billingSubscriptionCancelInputSchema
>

export const billingCheckoutCreateInputSchema = z.object({
    planId: z.string().min(1),
    successUrl: z.url(),
    cancelUrl: z.url(),
    /** Caller key that makes a repeated create return the first session. */
    idempotencyKey: z.string().min(8),
})
export type BillingCheckoutCreateInput = z.output<
    typeof billingCheckoutCreateInputSchema
>

export const billingCheckoutGetQuerySchema = z.object({
    id: z.uuid(),
})
export type BillingCheckoutGetQuery = z.output<
    typeof billingCheckoutGetQuerySchema
>

export const billingInvoiceListQuerySchema = z.object({
    status: billingInvoiceStatusSchema.optional(),
    offset: z.coerce.number().int().min(0).default(0),
    limit: z.coerce.number().int().min(1).max(100).default(20),
})
export type BillingInvoiceListQuery = z.output<
    typeof billingInvoiceListQuerySchema
>

export const billingInvoiceIdInputSchema = z.object({
    id: z.uuid(),
})
export type BillingInvoiceIdInput = z.output<typeof billingInvoiceIdInputSchema>

export const billingInvoicePreviewQuerySchema = z.object({
    periodStart: z.string().min(1),
    periodEnd: z.string().min(1),
})
export type BillingInvoicePreviewQuery = z.output<
    typeof billingInvoicePreviewQuerySchema
>

export const billingInvoiceCreateDraftInputSchema = z.object({
    periodStart: z.string().min(1),
    periodEnd: z.string().min(1),
    taxRateBps: z.int().min(0).max(10000).optional(),
    notes: z.string().optional(),
})
export type BillingInvoiceCreateDraftInput = z.output<
    typeof billingInvoiceCreateDraftInputSchema
>

export const billingInvoiceVoidInputSchema = z.object({
    id: z.uuid(),
    reason: z.string().min(1),
})
export type BillingInvoiceVoidInput = z.output<
    typeof billingInvoiceVoidInputSchema
>

export const billingInvoiceMarkPaidInputSchema = z.object({
    id: z.uuid(),
    note: z.string().optional(),
})
export type BillingInvoiceMarkPaidInput = z.output<
    typeof billingInvoiceMarkPaidInputSchema
>

export const billingInvoiceMarkUncollectibleInputSchema = z.object({
    id: z.uuid(),
    reason: z.string().min(1),
})
export type BillingInvoiceMarkUncollectibleInput = z.output<
    typeof billingInvoiceMarkUncollectibleInputSchema
>

export const billingInvoiceExportInputSchema = z.object({
    id: z.uuid(),
})
export type BillingInvoiceExportInput = z.output<
    typeof billingInvoiceExportInputSchema
>

/** Result of a delete/unassign: the row is gone, the response says so. */
export const billingDeletedSchema = z.object({
    deleted: z.boolean(),
})
export type BillingDeleted = z.output<typeof billingDeletedSchema>

// ─── Procedure builders ─────────────────────────────────────────────────────

const metaOps = standard.zod(billingMetaSchema, 'billingMeta')
const priceSheetListOps = standard.zod(
    billingPriceSheetListSchema,
    'billingPriceSheetList'
)
const priceSheetOps = standard.zod(billingPriceSheetSchema, 'billingPriceSheet')
const costCentreListOps = standard.zod(
    billingCostCentreListSchema,
    'billingCostCentreList'
)
const costCentreOps = standard.zod(billingCostCentreSchema, 'billingCostCentre')
const assignmentOps = standard.zod(
    billingCostCentreAssignmentSchema,
    'billingCostCentreAssignment'
)
const budgetListOps = standard.zod(billingBudgetListSchema, 'billingBudgetList')
const budgetOps = standard.zod(billingBudgetSchema, 'billingBudget')
const budgetStatusListOps = standard.zod(
    billingBudgetStatusListSchema,
    'billingBudgetStatusList'
)
const budgetAlertListOps = standard.zod(
    billingBudgetAlertListSchema,
    'billingBudgetAlertList'
)
const showbackOps = standard.zod(
    billingShowbackReportSchema,
    'billingShowbackReport'
)
const fileOps = standard.zod(billingFileSchema, 'billingFile')
const planPriceOps = standard.zod(billingPlanPriceSchema, 'billingPlanPrice')
const accountOps = standard.zod(billingAccountSchema, 'billingAccount')
const paymentMethodListOps = standard.zod(
    billingPaymentMethodListSchema,
    'billingPaymentMethodList'
)
const subscriptionOps = standard.zod(
    billingSubscriptionSchema,
    'billingSubscription'
)
const checkoutOps = standard.zod(
    billingCheckoutSessionSchema,
    'billingCheckoutSession'
)
const invoiceListOps = standard.zod(
    billingInvoiceListSchema,
    'billingInvoiceList'
)
const invoiceDetailOps = standard.zod(
    billingInvoiceDetailSchema,
    'billingInvoiceDetail'
)
const invoicePreviewOps = standard.zod(
    billingInvoicePreviewSchema,
    'billingInvoicePreview'
)
const deletedOps = standard.zod(billingDeletedSchema, 'billingDeleted')

// ─── Discovery ──────────────────────────────────────────────────────────────

export const billingMetaGetContract = metaOps
    .list()
    .path('/meta')
    .input((input) => input.query(z.object({})))
    .output(billingMetaSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Price sheets ───────────────────────────────────────────────────────────

export const billingPriceSheetListContract = priceSheetListOps
    .list()
    .path('/price-sheets')
    .input((input) => input.query(billingPriceSheetListQuerySchema))
    .output(billingPriceSheetListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const billingPriceSheetCreateContract = priceSheetOps
    .create()
    .path('/price-sheets/create')
    .input((input) => input.body(billingPriceSheetCreateInputSchema))
    .output(billingPriceSheetSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const billingPriceSheetUpdateContract = priceSheetOps
    .create()
    .path('/price-sheets/update')
    .input((input) => input.body(billingPriceSheetUpdateInputSchema))
    .output(billingPriceSheetSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const billingPriceSheetActivateContract = priceSheetOps
    .create()
    .path('/price-sheets/activate')
    .input((input) => input.body(billingPriceSheetIdInputSchema))
    .output(billingPriceSheetSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const billingPriceSheetArchiveContract = priceSheetOps
    .create()
    .path('/price-sheets/archive')
    .input((input) => input.body(billingPriceSheetIdInputSchema))
    .output(billingPriceSheetSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Cost centres ───────────────────────────────────────────────────────────

export const billingCostCentreListContract = costCentreListOps
    .list()
    .path('/cost-centres')
    .input((input) => input.query(z.object({})))
    .output(billingCostCentreListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const billingCostCentreCreateContract = costCentreOps
    .create()
    .path('/cost-centres/create')
    .input((input) => input.body(billingCostCentreCreateInputSchema))
    .output(billingCostCentreSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const billingCostCentreUpdateContract = costCentreOps
    .create()
    .path('/cost-centres/update')
    .input((input) => input.body(billingCostCentreUpdateInputSchema))
    .output(billingCostCentreSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const billingCostCentreRemoveContract = deletedOps
    .create()
    .path('/cost-centres/remove')
    .input((input) => input.body(billingCostCentreIdInputSchema))
    .output(billingDeletedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const billingCostCentreAssignContract = assignmentOps
    .create()
    .path('/cost-centres/assign')
    .input((input) => input.body(billingCostCentreAssignInputSchema))
    .output(billingCostCentreAssignmentSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const billingCostCentreUnassignContract = deletedOps
    .create()
    .path('/cost-centres/unassign')
    .input((input) => input.body(billingCostCentreUnassignInputSchema))
    .output(billingDeletedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Budgets ────────────────────────────────────────────────────────────────

export const billingBudgetListContract = budgetListOps
    .list()
    .path('/budgets')
    .input((input) => input.query(z.object({})))
    .output(billingBudgetListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const billingBudgetCreateContract = budgetOps
    .create()
    .path('/budgets/create')
    .input((input) => input.body(billingBudgetCreateInputSchema))
    .output(billingBudgetSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const billingBudgetUpdateContract = budgetOps
    .create()
    .path('/budgets/update')
    .input((input) => input.body(billingBudgetUpdateInputSchema))
    .output(billingBudgetSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const billingBudgetRemoveContract = deletedOps
    .create()
    .path('/budgets/remove')
    .input((input) => input.body(billingBudgetIdInputSchema))
    .output(billingDeletedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const billingBudgetStatusContract = budgetStatusListOps
    .list()
    .path('/budgets/status')
    .input((input) => input.query(billingBudgetRangeQuerySchema))
    .output(billingBudgetStatusListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const billingBudgetEvaluateContract = budgetStatusListOps
    .create()
    .path('/budgets/evaluate')
    .input((input) => input.body(billingBudgetEvaluateInputSchema))
    .output(billingBudgetStatusListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const billingBudgetAlertsContract = budgetAlertListOps
    .list()
    .path('/budgets/alerts')
    .input((input) => input.query(billingBudgetRangeQuerySchema))
    .output(billingBudgetAlertListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Showback ───────────────────────────────────────────────────────────────

export const billingShowbackReportContract = showbackOps
    .list()
    .path('/showback')
    .input((input) => input.query(billingShowbackQuerySchema))
    .output(billingShowbackReportSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const billingShowbackExportContract = fileOps
    .create()
    .path('/showback/export')
    .input((input) => input.body(billingShowbackExportInputSchema))
    .output(billingFileSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Plan prices ────────────────────────────────────────────────────────────

export const billingPlanPriceSetContract = planPriceOps
    .create()
    .path('/plans/price')
    .input((input) => input.body(billingPlanPriceInputSchema))
    .output(billingPlanPriceSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Account ────────────────────────────────────────────────────────────────

export const billingAccountGetContract = accountOps
    .list()
    .path('/account')
    .input((input) => input.query(z.object({})))
    .output(billingAccountSchema.nullable())
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const billingAccountCreateContract = accountOps
    .create()
    .path('/account/create')
    .input((input) => input.body(billingAccountCreateInputSchema))
    .output(billingAccountSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const billingAccountUpdateContract = accountOps
    .create()
    .path('/account/update')
    .input((input) => input.body(billingAccountUpdateInputSchema))
    .output(billingAccountSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const billingAccountPaymentMethodsContract = paymentMethodListOps
    .list()
    .path('/account/payment-methods')
    .input((input) => input.query(z.object({})))
    .output(billingPaymentMethodListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Subscription and checkout ──────────────────────────────────────────────

export const billingSubscriptionGetContract = subscriptionOps
    .list()
    .path('/subscription')
    .input((input) => input.query(z.object({})))
    .output(billingSubscriptionSchema.nullable())
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const billingSubscriptionChangePlanContract = subscriptionOps
    .create()
    .path('/subscription/change-plan')
    .input((input) => input.body(billingSubscriptionPlanInputSchema))
    .output(billingSubscriptionSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const billingSubscriptionCancelContract = subscriptionOps
    .create()
    .path('/subscription/cancel')
    .input((input) => input.body(billingSubscriptionCancelInputSchema))
    .output(billingSubscriptionSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const billingSubscriptionResumeContract = subscriptionOps
    .create()
    .path('/subscription/resume')
    .input((input) => input.body(z.object({})))
    .output(billingSubscriptionSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const billingCheckoutCreateContract = checkoutOps
    .create()
    .path('/checkout/create')
    .input((input) => input.body(billingCheckoutCreateInputSchema))
    .output(billingCheckoutSessionSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const billingCheckoutGetContract = checkoutOps
    .list()
    .path('/checkout/get')
    .input((input) => input.query(billingCheckoutGetQuerySchema))
    .output(billingCheckoutSessionSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Invoices ───────────────────────────────────────────────────────────────

export const billingInvoiceListContract = invoiceListOps
    .list()
    .path('/invoices')
    .input((input) => input.query(billingInvoiceListQuerySchema))
    .output(billingInvoiceListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const billingInvoiceGetContract = invoiceDetailOps
    .list()
    .path('/invoices/get')
    .input((input) => input.query(billingInvoiceIdInputSchema))
    .output(billingInvoiceDetailSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const billingInvoicePreviewContract = invoicePreviewOps
    .list()
    .path('/invoices/preview')
    .input((input) => input.query(billingInvoicePreviewQuerySchema))
    .output(billingInvoicePreviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const billingInvoiceCreateDraftContract = invoiceDetailOps
    .create()
    .path('/invoices/create-draft')
    .input((input) => input.body(billingInvoiceCreateDraftInputSchema))
    .output(billingInvoiceDetailSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const billingInvoiceIssueContract = invoiceDetailOps
    .create()
    .path('/invoices/issue')
    .input((input) => input.body(billingInvoiceIdInputSchema))
    .output(billingInvoiceDetailSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const billingInvoiceMarkPaidContract = invoiceDetailOps
    .create()
    .path('/invoices/mark-paid')
    .input((input) => input.body(billingInvoiceMarkPaidInputSchema))
    .output(billingInvoiceDetailSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const billingInvoiceVoidContract = invoiceDetailOps
    .create()
    .path('/invoices/void')
    .input((input) => input.body(billingInvoiceVoidInputSchema))
    .output(billingInvoiceDetailSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const billingInvoiceMarkUncollectibleContract = invoiceDetailOps
    .create()
    .path('/invoices/mark-uncollectible')
    .input((input) => input.body(billingInvoiceMarkUncollectibleInputSchema))
    .output(billingInvoiceDetailSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const billingInvoiceRetryContract = invoiceDetailOps
    .create()
    .path('/invoices/retry')
    .input((input) => input.body(billingInvoiceIdInputSchema))
    .output(billingInvoiceDetailSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const billingInvoiceExportContract = fileOps
    .create()
    .path('/invoices/export')
    .input((input) => input.body(billingInvoiceExportInputSchema))
    .output(billingFileSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Router ─────────────────────────────────────────────────────────────────

export const billingContract = oc
    .meta(openapi({ tags: ['Billing'], prefix: '/billing' }))
    .router({
        meta: {
            get: billingMetaGetContract,
        },
        priceSheets: {
            list: billingPriceSheetListContract,
            create: billingPriceSheetCreateContract,
            update: billingPriceSheetUpdateContract,
            activate: billingPriceSheetActivateContract,
            archive: billingPriceSheetArchiveContract,
        },
        costCentres: {
            list: billingCostCentreListContract,
            create: billingCostCentreCreateContract,
            update: billingCostCentreUpdateContract,
            remove: billingCostCentreRemoveContract,
            assign: billingCostCentreAssignContract,
            unassign: billingCostCentreUnassignContract,
        },
        budgets: {
            list: billingBudgetListContract,
            create: billingBudgetCreateContract,
            update: billingBudgetUpdateContract,
            remove: billingBudgetRemoveContract,
            status: billingBudgetStatusContract,
            evaluate: billingBudgetEvaluateContract,
            alerts: billingBudgetAlertsContract,
        },
        showback: {
            report: billingShowbackReportContract,
            exportCsv: billingShowbackExportContract,
        },
        plans: {
            setPrice: billingPlanPriceSetContract,
        },
        accounts: {
            get: billingAccountGetContract,
            create: billingAccountCreateContract,
            update: billingAccountUpdateContract,
            paymentMethods: billingAccountPaymentMethodsContract,
        },
        subscriptions: {
            get: billingSubscriptionGetContract,
            changePlan: billingSubscriptionChangePlanContract,
            cancel: billingSubscriptionCancelContract,
            resume: billingSubscriptionResumeContract,
        },
        checkout: {
            create: billingCheckoutCreateContract,
            get: billingCheckoutGetContract,
        },
        invoices: {
            list: billingInvoiceListContract,
            get: billingInvoiceGetContract,
            preview: billingInvoicePreviewContract,
            createDraft: billingInvoiceCreateDraftContract,
            issue: billingInvoiceIssueContract,
            markPaid: billingInvoiceMarkPaidContract,
            void: billingInvoiceVoidContract,
            markUncollectible: billingInvoiceMarkUncollectibleContract,
            retry: billingInvoiceRetryContract,
            exportCsv: billingInvoiceExportContract,
        },
    })

export type BillingContract = typeof billingContract
