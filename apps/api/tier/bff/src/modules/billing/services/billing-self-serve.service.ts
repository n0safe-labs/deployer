import { createHash } from 'node:crypto'

import { Context, Effect } from 'effect'

import type {
    BillingInvoiceArtifact,
    BillingInvoicePdf,
    BillingInvoiceReconciliation,
    BillingPlanChange,
    BillingPlanChangeHistoryQuery,
    BillingPlanChangeInput,
    BillingPlanChangeList,
    BillingPlanChangePreview,
    BillingPlanChangeRefusal,
    BillingSelfServePlan,
} from '@deployer/bff-contracts/modules/billing'
import {
    BILLING_BUYER_TAX_ID_SETTING,
    BILLING_SELLER_ADDRESS_SETTING,
    BILLING_SELLER_NAME_SETTING,
    BILLING_SELLER_TAX_ID_SETTING,
} from '@deployer/bff-contracts/modules/billing'
import { PROJECT_PLAN_CATALOG } from '@deployer/contracts-entities'
import { projectContract } from '@deployer/project-contracts'
import {
    meteringContract as runtimeMeteringContract,
    type MeteringBucket,
} from '@deployer/runtime-contracts'
import type {
    BillingAccountRow,
    BillingSubscriptionRow,
} from '@deployer/schema/global/billing/account'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import type { PlatformAuditActor } from '../../platform-audit/services/platform-audit.service'
import { requestAuditMetadata } from '../../platform-audit/services/platform-audit.metadata'
import { attempt, newOutcomes } from '../../settings/read-outcome'
import {
    BillingDependencyMissingError,
    BillingMissingTaxIdentityError,
    BillingNotFoundError,
    BillingPlanChangeRefusedError,
    BillingProviderError,
    BillingValidationError,
    type BillingPlanChangeExceeding,
} from '../billing.errors'
import { BillingClientsPort } from '../billing.ports'
import {
    toInvoiceArtifact,
    toInvoiceLine,
    toPlanChange,
} from '../billing.mapper'
import { renderInvoicePdf, type InvoicePdfParty } from '../domain/invoice-pdf'
import { budgetPeriodWindow, meteringWindowFor } from '../domain/period'
import {
    exceedingUsage,
    proratePlanChange,
    type CurrentUsage,
    type PlanProration,
} from '../domain/plan-change'
import {
    reconcileInvoice,
    type ReconciliationSheet,
} from '../domain/reconciliation'
import { StripeProvider } from '../providers/stripe.provider'
import { BillingAccountRepository } from '../repositories/billing-account.repository'
import { CostAllocationRepository } from '../repositories/cost-allocation.repository'
import { InvoiceRepository } from '../repositories/invoice.repository'
import { BillingSelfServeRepository } from '../repositories/self-serve.repository'

import { BillingAccountService } from './billing-account.service'

/**
 * Billing self-serve (`D07`): plan/seat preview+apply, invoice PDF with tax
 * identity, and usage-to-invoice reconciliation.
 *
 * ── WHY APPLY DELEGATES TO `BillingAccountService.changePlan` ──────────────
 * The account service already owns the provider rules: a live Stripe
 * subscription is never rewritten locally, a manual change is an incomplete
 * intent until its invoice is paid, and an unconfigured Stripe account
 * refuses rather than silently going manual. Self-serve adds only what that
 * path lacked — a priced preview, a seat quantity, the below-usage refusal,
 * the history ledger row and the audit event — and calls it. The one
 * addition is `StripeProvider.changeSubscription` for a live provider
 * subscription, because the pre-existing path deliberately left those to a
 * checkout hand-off that needs browser URLs this API does not carry.
 *
 * ── WHY AN UNPRICED PLAN IS A REFUSAL, NOT A FALLBACK ──────────────────────
 * Picking a plan means picking a stored `billing_plan_price` row for the
 * account currency (and a stored `platform_plans` limits row). There is no
 * hardcoded sellable list here: the catalogue names in contracts-entities
 * are used only to label a plan the rows already sold. No price row ⇒ the
 * plan cannot be previewed or applied, and the error says which price to set.
 *
 * ── WHY THE PDF REFUSES ON MISSING TAX IDENTITY ────────────────────────────
 * Seller identity lives in `app_config` (`billing.seller.*`); buyer identity
 * is the billing account's `tax_id`. Either missing is a typed
 * `dependency_missing` refusal naming the exact setting key. Rendering a
 * PDF with a blank tax id would manufacture a defective legal document, so
 * the check runs before any byte is rendered or stored.
 *
 * Degraded paths: the stored plan price is read here as a per-seat interval
 * price (see `domain/plan-change.ts`); the legacy flat checkout and invoice
 * subscription line (quantity 1) predate seat billing and are unchanged. A
 * failed audit append after a provider-applied change records `auditRef:
 * null` on the history row (the append failure is logged by the recorder)
 * instead of failing an already-applied change.
 */

function planNameOf(planId: string): string {
    return (
        PROJECT_PLAN_CATALOG.find((plan) => plan.id === planId)?.name ?? planId
    )
}

/** `app_config` values are JSON-encoded strings; tolerate a raw string too. */
function settingText(raw: string | null): string | null {
    if (raw === null) return null
    const trimmed = raw.trim()
    if (trimmed === '') return null
    try {
        const parsed: unknown = JSON.parse(trimmed)
        if (typeof parsed === 'string') {
            const value = parsed.trim()
            return value === '' ? null : value
        }
        if (typeof parsed === 'object' && parsed !== null) {
            return formatAddressRecord(
                parsed as Readonly<Record<string, unknown>>
            )
        }
        return trimmed
    } catch {
        return trimmed
    }
}

function formatAddressRecord(
    address: Readonly<Record<string, unknown>>
): string | null {
    const parts: string[] = []
    for (const [key, value] of Object.entries(address)) {
        if (typeof value === 'string' && value.trim() !== '') {
            parts.push(`${key}: ${value.trim()}`)
        } else if (typeof value === 'number' && Number.isFinite(value)) {
            parts.push(`${key}: ${String(value)}`)
        }
    }
    return parts.length > 0 ? parts.join('; ') : null
}

type ProjectUsageRow = {
    readonly archivedAt?: string | null
    readonly _count?: { readonly members?: number; readonly services?: number }
}

function refusalReason(
    refusal: BillingPlanChangeRefusal,
    targetPlanName: string
): string {
    if (refusal.code === 'usage_not_checked') {
        return 'Cannot apply this plan change: current usage could not be checked (the projects or metering read failed), so no downgrade decision can be made honestly. Retry when those reads answer.'
    }
    const parts = refusal.exceeding.map((item) => {
        const label =
            item.kind === 'storage'
                ? `${String(item.current)} storage bytes`
                : `${String(item.current)} ${item.kind}`
        const limit =
            item.kind === 'storage'
                ? `${String(item.limit)} storage bytes`
                : `${String(item.limit)} ${item.kind}`
        return `${label} exceeds the ${targetPlanName} limit of ${limit}`
    })
    return `Cannot apply this plan change: ${parts.join('; ')}. Reduce the usage above or choose a plan with higher limits.`
}

type PlanChangeComputation = {
    readonly account: BillingAccountRow
    readonly currentSubscription: BillingSubscriptionRow | null
    readonly currentPerSeatMinor: number
    readonly currentPriceFound: boolean
    readonly targetPerSeatMinor: number
    readonly targetLimits: {
        readonly seats: number
        readonly services: number
        readonly storageBytes: number
    }
    readonly periodStart: Date
    readonly periodEnd: Date
    readonly proration: PlanProration
    readonly currentUsage: CurrentUsage | null
    readonly refusal: BillingPlanChangeRefusal | null
}

class BillingSelfServeServiceImpl {
    previewPlanChange(
        input: BillingPlanChangeInput
    ): Effect.Effect<
        BillingPlanChangePreview,
        StorageFailure | BillingNotFoundError | BillingValidationError,
        | BillingAccountRepository
        | CostAllocationRepository
        | BillingSelfServeRepository
        | BillingClientsPort
        | DatabasePort
    > {
        return Effect.gen({ self: this }, function* () {
            const now = new Date()
            const computed = yield* this.computePlanChange(input, now)
            const { account, currentSubscription } = computed
            const toPlan = (
                planId: string,
                priceMinor: number | null
            ): BillingSelfServePlan => ({
                planId,
                name: planNameOf(planId),
                priceAmountMinor: priceMinor,
                currency: account.currency as BillingSelfServePlan['currency'],
                interval: priceMinor === null ? null : 'month',
            })
            return {
                targetPlanId: input.targetPlanId,
                seats: input.seats,
                currency:
                    account.currency as BillingPlanChangePreview['currency'],
                effectiveAt: now.toISOString(),
                currentPlan:
                    currentSubscription === null
                        ? null
                        : toPlan(
                              currentSubscription.planId,
                              computed.currentPriceFound
                                  ? computed.currentPerSeatMinor
                                  : null
                          ),
                targetPlan: toPlan(
                    input.targetPlanId,
                    computed.targetPerSeatMinor
                ),
                currentSeats: currentSubscription?.quantity ?? 0,
                targetSeats: input.seats,
                seatDelta: input.seats - (currentSubscription?.quantity ?? 0),
                proratedChargeMinor: computed.proration.totalMinor,
                periodStart: computed.periodStart.toISOString(),
                periodEnd: computed.periodEnd.toISOString(),
                remainingFractionBps: computed.proration.remainingFractionBps,
                lines: computed.proration.lines.map((line) => ({
                    ...line,
                    currency:
                        line.currency as BillingPlanChangePreview['lines'][number]['currency'],
                })),
                currentUsage: computed.currentUsage,
                refusal: computed.refusal,
            }
        })
    }

    applyPlanChange(
        actor: PlatformAuditActor,
        input: BillingPlanChangeInput
    ): Effect.Effect<
        BillingPlanChange,
        | StorageFailure
        | BillingNotFoundError
        | BillingValidationError
        | BillingDependencyMissingError
        | BillingPlanChangeRefusedError
        | BillingProviderError,
        | BillingAccountRepository
        | CostAllocationRepository
        | BillingSelfServeRepository
        | BillingClientsPort
        | BillingAccountService
        | StripeProvider
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    > {
        return Effect.gen({ self: this }, function* () {
            const now = new Date()
            const accounts = yield* BillingAccountRepository
            const selfServe = yield* BillingSelfServeRepository
            const computed = yield* this.computePlanChange(input, now)
            if (computed.refusal !== null) {
                return yield* new BillingPlanChangeRefusedError({
                    code: computed.refusal.code,
                    exceeding: computed.refusal
                        .exceeding as readonly BillingPlanChangeExceeding[],
                    reason: refusalReason(
                        computed.refusal,
                        planNameOf(input.targetPlanId)
                    ),
                })
            }
            const { account, currentSubscription } = computed

            let subscriptionId: string
            if (account.provider === 'stripe') {
                const stripe = yield* StripeProvider
                if (!stripe.status().configured) {
                    return yield* new BillingDependencyMissingError({
                        dependency: 'STRIPE_SECRET_KEY',
                        reason: 'This account is billed through Stripe, but STRIPE_SECRET_KEY is not set.',
                    })
                }
                if (
                    currentSubscription !== null &&
                    currentSubscription.provider === 'stripe' &&
                    currentSubscription.providerSubscriptionId !== null
                ) {
                    // The provider applies the change (with its own
                    // proration); the local row mirrors the confirmed plan
                    // and quantity only after the provider accepted it.
                    yield* stripe.changeSubscription({
                        providerSubscriptionId:
                            currentSubscription.providerSubscriptionId,
                        planId: input.targetPlanId,
                        planName: planNameOf(input.targetPlanId),
                        currency: account.currency,
                        amountMinor: computed.targetPerSeatMinor,
                        interval: 'month',
                        quantity: input.seats,
                        organizationId: account.organizationId,
                        billingAccountId: account.id,
                    })
                    const updated = yield* accounts.updateSubscription(
                        currentSubscription.id,
                        { planId: input.targetPlanId, quantity: input.seats }
                    )
                    subscriptionId = updated?.id ?? currentSubscription.id
                } else {
                    const billing = yield* BillingAccountService
                    const delegated = yield* billing.changePlan({
                        planId: input.targetPlanId,
                    })
                    const updated = yield* accounts.updateSubscription(
                        delegated.id,
                        { quantity: input.seats }
                    )
                    subscriptionId = updated?.id ?? delegated.id
                }
            } else {
                const billing = yield* BillingAccountService
                const delegated = yield* billing.changePlan({
                    planId: input.targetPlanId,
                })
                const updated = yield* accounts.updateSubscription(
                    delegated.id,
                    { quantity: input.seats }
                )
                subscriptionId = updated?.id ?? delegated.id
            }

            const audit = yield* PlatformAuditService
            const auditEvent = yield* audit
                .append({
                    actorUserId: actor.userId,
                    actorLabel: actor.label,
                    action: 'billing.plan_change.applied',
                    resourceType: 'billing_subscription',
                    resourceId: subscriptionId,
                    summary: `Plan changed from ${currentSubscription?.planId ?? 'none'} to ${input.targetPlanId} for ${String(input.seats)} seat(s); prorated ${String(computed.proration.totalMinor)} ${account.currency}.`,
                    metadata: requestAuditMetadata(
                        'POST',
                        '/billing/plans/apply-change',
                        200,
                        ['targetPlanId', 'seats']
                    ),
                })
                .pipe(Effect.catchCause(() => Effect.succeed(null)))

            const row = yield* selfServe.insertPlanChange({
                organizationId: account.organizationId,
                billingAccountId: account.id,
                fromPlanId: currentSubscription?.planId ?? null,
                toPlanId: input.targetPlanId,
                fromSeats: currentSubscription?.quantity ?? 0,
                toSeats: input.seats,
                proratedChargeMinor: computed.proration.totalMinor,
                currency: account.currency,
                effectiveAt: now,
                provider: account.provider,
                auditRef: auditEvent === null ? null : String(auditEvent.id),
                actorUserId: actor.userId,
                actorLabel: actor.label,
            })
            return toPlanChange(row)
        })
    }

    listPlanChanges(
        query: BillingPlanChangeHistoryQuery
    ): Effect.Effect<
        BillingPlanChangeList,
        StorageFailure,
        BillingSelfServeRepository | DatabasePort
    > {
        return Effect.gen(function* () {
            const selfServe = yield* BillingSelfServeRepository
            const page = yield* selfServe.listPlanChanges(query)
            return {
                changes: page.rows.map(toPlanChange),
                total: page.total,
            }
        })
    }

    invoicePdf(
        invoiceId: string
    ): Effect.Effect<
        BillingInvoicePdf,
        StorageFailure | BillingNotFoundError | BillingMissingTaxIdentityError,
        | InvoiceRepository
        | BillingAccountRepository
        | BillingSelfServeRepository
        | DatabasePort
    > {
        return Effect.gen({ self: this }, function* () {
            const invoices = yield* InvoiceRepository
            const accounts = yield* BillingAccountRepository
            const selfServe = yield* BillingSelfServeRepository

            const invoice = yield* invoices.findInvoice(invoiceId)
            if (invoice === null) {
                return yield* new BillingNotFoundError({
                    entity: 'invoice',
                    id: invoiceId,
                })
            }
            const account = yield* accounts.findAccountById(
                invoice.billingAccountId
            )
            if (account === null) {
                return yield* new BillingNotFoundError({
                    entity: 'account',
                    id: invoice.billingAccountId,
                })
            }
            const lineRows = yield* invoices.listLines(invoice.id)

            const [sellerNameRaw, sellerTaxRaw, sellerAddressRaw] =
                yield* Effect.all(
                    [
                        selfServe.findAppConfigValue(
                            BILLING_SELLER_NAME_SETTING
                        ),
                        selfServe.findAppConfigValue(
                            BILLING_SELLER_TAX_ID_SETTING
                        ),
                        selfServe.findAppConfigValue(
                            BILLING_SELLER_ADDRESS_SETTING
                        ),
                    ] as const,
                    { concurrency: 'unbounded' }
                )
            const sellerName = settingText(sellerNameRaw)
            if (sellerName === null) {
                return yield* new BillingMissingTaxIdentityError({
                    missingSetting: BILLING_SELLER_NAME_SETTING,
                    reason: `Cannot render the invoice PDF: set the seller name in the app_config key '${BILLING_SELLER_NAME_SETTING}'.`,
                })
            }
            const sellerTaxId = settingText(sellerTaxRaw)
            if (sellerTaxId === null) {
                return yield* new BillingMissingTaxIdentityError({
                    missingSetting: BILLING_SELLER_TAX_ID_SETTING,
                    reason: `Cannot render the invoice PDF: set the seller tax ID in the app_config key '${BILLING_SELLER_TAX_ID_SETTING}'.`,
                })
            }
            const buyerTaxId =
                account.taxId === null || account.taxId.trim() === ''
                    ? null
                    : account.taxId.trim()
            if (buyerTaxId === null) {
                return yield* new BillingMissingTaxIdentityError({
                    missingSetting: BILLING_BUYER_TAX_ID_SETTING,
                    reason: `Cannot render the invoice PDF: set the buyer tax ID on the billing account (the '${BILLING_BUYER_TAX_ID_SETTING}' column, via the account update taxId field).`,
                })
            }

            const seller: InvoicePdfParty = {
                name: sellerName,
                taxId: sellerTaxId,
                addressText: settingText(sellerAddressRaw),
                email: null,
            }
            const buyer: InvoicePdfParty = {
                name: account.displayName,
                taxId: buyerTaxId,
                addressText: formatAddressRecord(account.address),
                email: account.billingEmail,
            }
            const buffer = renderInvoicePdf({
                number: invoice.number,
                status: invoice.status,
                currency: invoice.currency,
                periodStart: invoice.periodStart.toISOString(),
                periodEnd: invoice.periodEnd.toISOString(),
                issuedAt: invoice.issuedAt?.toISOString() ?? null,
                dueAt: invoice.dueAt?.toISOString() ?? null,
                seller,
                buyer,
                lines: lineRows,
                subtotalMinor: invoice.subtotalMinor,
                taxMinor: invoice.taxMinor,
                taxRateBps: invoice.taxRateBps,
                taxReverseCharge: invoice.taxReverseCharge,
                totalMinor: invoice.totalMinor,
                amountPaidMinor: invoice.amountPaidMinor,
                amountDueMinor: invoice.amountDueMinor,
                notes: invoice.notes,
            })
            const sha256 = createHash('sha256').update(buffer).digest('hex')
            const filename = `invoice-${invoice.number}.pdf`
            const artifact = yield* selfServe.upsertInvoiceArtifact({
                organizationId: invoice.organizationId,
                billingAccountId: account.id,
                invoiceId: invoice.id,
                number: invoice.number,
                filename,
                byteLength: buffer.byteLength,
                sha256,
                content: buffer,
                sellerTaxId,
                buyerTaxId,
            })
            return {
                invoiceId: invoice.id,
                number: invoice.number,
                filename: artifact.filename,
                mediaType: 'application/pdf',
                byteLength: artifact.byteLength,
                sha256: artifact.sha256,
                contentBase64: buffer.toString('base64'),
                generatedAt: artifact.updatedAt.toISOString(),
            }
        })
    }

    invoiceArtifact(
        invoiceId: string
    ): Effect.Effect<
        BillingInvoiceArtifact,
        StorageFailure | BillingNotFoundError,
        InvoiceRepository | BillingSelfServeRepository | DatabasePort
    > {
        return Effect.gen(function* () {
            const invoices = yield* InvoiceRepository
            const selfServe = yield* BillingSelfServeRepository
            const invoice = yield* invoices.findInvoice(invoiceId)
            if (invoice === null) {
                return yield* new BillingNotFoundError({
                    entity: 'invoice',
                    id: invoiceId,
                })
            }
            const artifact = yield* selfServe.findInvoiceArtifactByInvoiceId(
                invoice.id
            )
            if (artifact === null) {
                return yield* new BillingNotFoundError({
                    entity: 'invoice artifact',
                    id: invoice.id,
                })
            }
            return toInvoiceArtifact(artifact)
        })
    }

    reconcile(
        invoiceId: string
    ): Effect.Effect<
        BillingInvoiceReconciliation,
        StorageFailure | BillingNotFoundError,
        | InvoiceRepository
        | CostAllocationRepository
        | BillingClientsPort
        | DatabasePort
    > {
        return Effect.gen(function* () {
            const invoices = yield* InvoiceRepository
            const costs = yield* CostAllocationRepository
            const clients = yield* BillingClientsPort
            const invoice = yield* invoices.findInvoice(invoiceId)
            if (invoice === null) {
                return yield* new BillingNotFoundError({
                    entity: 'invoice',
                    id: invoiceId,
                })
            }
            const [lineRows, sheetsAll] = yield* Effect.all(
                [
                    invoices.listLines(invoice.id),
                    costs.listPriceSheets({}),
                ] as const,
                { concurrency: 'unbounded' }
            )

            const now = new Date()
            let buckets: readonly MeteringBucket[] | null = null
            const window = meteringWindowFor(invoice.periodStart, now)
            if (window !== null) {
                const runtime = clients.effectFor(
                    'runtime',
                    runtimeMeteringContract
                )
                const projects = clients.effectFor('project', projectContract)
                const outcomes = newOutcomes<'metering' | 'projects'>()
                const [read, page] = yield* Effect.all(
                    [
                        attempt(
                            outcomes,
                            'metering',
                            runtime.get({ query: { range: window } })
                        ),
                        attempt(
                            outcomes,
                            'projects',
                            projects.list({ query: { limit: 100, offset: 0 } })
                        ),
                    ] as const,
                    { concurrency: 'unbounded' }
                )
                if (read !== null && page !== null) {
                    const known = new Set(
                        (page.data ?? []).map(
                            (project) => (project as { id: string }).id
                        )
                    )
                    buckets = read.buckets.filter(
                        (bucket) =>
                            known.has(bucket.projectId) &&
                            new Date(bucket.bucketStart) >=
                                invoice.periodStart &&
                            new Date(bucket.bucketStart) < invoice.periodEnd
                    )
                }
            }

            const sheets: ReconciliationSheet[] = sheetsAll.map(
                ({ sheet, rates }) => ({
                    id: sheet.id,
                    currency: sheet.currency,
                    effectiveFrom: sheet.effectiveFrom,
                    effectiveTo: sheet.effectiveTo,
                    rates: rates.map((rate) => ({
                        metric: rate.metric,
                        unitSize: rate.unitSize,
                        priceMinor: rate.priceMinor,
                    })),
                })
            )

            return reconcileInvoice({
                invoice: {
                    id: invoice.id,
                    number: invoice.number,
                    currency: invoice.currency,
                    periodStart: invoice.periodStart,
                    periodEnd: invoice.periodEnd,
                    priceSheetId: invoice.priceSheetId,
                    subtotalMinor: invoice.subtotalMinor,
                    taxRateBps: invoice.taxRateBps,
                    taxBehavior: invoice.taxBehavior,
                },
                lines: lineRows.map((row) => ({
                    ...toInvoiceLine(row),
                    priceSheetId: row.priceSheetId,
                    priceSheetRateId: row.priceSheetRateId,
                })),
                buckets,
                sheets,
                generatedAt: now,
            })
        })
    }

    private computePlanChange(
        input: BillingPlanChangeInput,
        now: Date
    ): Effect.Effect<
        PlanChangeComputation,
        StorageFailure | BillingNotFoundError | BillingValidationError,
        | BillingAccountRepository
        | CostAllocationRepository
        | BillingSelfServeRepository
        | BillingClientsPort
        | DatabasePort
    > {
        return Effect.gen(function* () {
            const accounts = yield* BillingAccountRepository
            const costs = yield* CostAllocationRepository
            const selfServe = yield* BillingSelfServeRepository
            const clients = yield* BillingClientsPort

            const account = yield* accounts.findAccount()
            if (account === null) {
                return yield* new BillingNotFoundError({
                    entity: 'account',
                    id: 'current',
                })
            }
            const targetPrice = yield* costs.findPlanPrice(
                input.targetPlanId,
                account.currency,
                'month'
            )
            if (targetPrice === null) {
                return yield* new BillingValidationError({
                    reason: `No stored monthly price for the '${input.targetPlanId}' plan in ${account.currency.toUpperCase()}; set one with the plan price (plans.setPrice) before it can be previewed or applied.`,
                })
            }
            const targetLimits = yield* selfServe.findPlanLimits(
                input.targetPlanId
            )
            if (targetLimits === null) {
                return yield* new BillingValidationError({
                    reason: `'${input.targetPlanId}' is not a sold plan: no stored plan limits row exists for it.`,
                })
            }

            const currentSubscription =
                yield* accounts.findCurrentSubscription()
            let currentPerSeatMinor = 0
            let currentPriceFound = false
            if (currentSubscription !== null) {
                const currentPrice = yield* costs.findPlanPrice(
                    currentSubscription.planId,
                    account.currency,
                    'month'
                )
                if (currentPrice !== null) {
                    currentPriceFound = true
                    currentPerSeatMinor = currentPrice.amountMinor
                }
            }

            // Current usage: per-project maxima for seats/services (the
            // catalogue's limits are per project), storage the per-project
            // maximum byte count metering recorded in the last 30 days.
            const runtime = clients.effectFor(
                'runtime',
                runtimeMeteringContract
            )
            const projects = clients.effectFor('project', projectContract)
            const outcomes = newOutcomes<'projects' | 'metering'>()
            const [page, read] = yield* Effect.all(
                [
                    attempt(
                        outcomes,
                        'projects',
                        projects.list({ query: { limit: 100, offset: 0 } })
                    ),
                    attempt(
                        outcomes,
                        'metering',
                        runtime.get({ query: { range: '30d' } })
                    ),
                ] as const,
                { concurrency: 'unbounded' }
            )

            let currentUsage: CurrentUsage | null = null
            if (page !== null && read !== null) {
                const rows = (page.data ?? []) as readonly ProjectUsageRow[]
                let seats = 0
                let services = 0
                for (const row of rows) {
                    if (row.archivedAt != null) continue
                    seats = Math.max(seats, row._count?.members ?? 0)
                    services = Math.max(services, row._count?.services ?? 0)
                }
                const storageByProject = new Map<string, number>()
                for (const bucket of read.buckets) {
                    if (bucket.storageBytesMax === null) continue
                    const existing = storageByProject.get(bucket.projectId) ?? 0
                    storageByProject.set(
                        bucket.projectId,
                        Math.max(existing, bucket.storageBytesMax)
                    )
                }
                let storageBytes = 0
                for (const value of storageByProject.values()) {
                    storageBytes = Math.max(storageBytes, value)
                }
                currentUsage = { seats, services, storageBytes }
            }

            const exceeding =
                currentUsage === null
                    ? []
                    : exceedingUsage({
                          actual: currentUsage,
                          requestedSeats: input.seats,
                          limits: targetLimits,
                      })
            const refusal: BillingPlanChangeRefusal | null =
                currentUsage === null
                    ? { code: 'usage_not_checked', exceeding: [] }
                    : exceeding.length > 0
                      ? { code: 'below_current_usage', exceeding }
                      : null

            const subscriptionPeriod =
                currentSubscription !== null &&
                currentSubscription.currentPeriodStart !== null &&
                currentSubscription.currentPeriodEnd !== null &&
                currentSubscription.currentPeriodEnd >
                    currentSubscription.currentPeriodStart
                    ? {
                          start: currentSubscription.currentPeriodStart,
                          end: currentSubscription.currentPeriodEnd,
                      }
                    : null
            const period =
                subscriptionPeriod ?? budgetPeriodWindow('monthly', now)
            const periodMs = period.end.getTime() - period.start.getTime()
            const remainingMs = Math.min(
                Math.max(0, period.end.getTime() - now.getTime()),
                Math.max(0, periodMs)
            )
            const proration = proratePlanChange({
                currentPerSeatMinor,
                targetPerSeatMinor: targetPrice.amountMinor,
                currentSeats: currentSubscription?.quantity ?? 0,
                targetSeats: input.seats,
                remainingMs,
                periodMs,
                currency: account.currency,
                currentPlanName:
                    currentSubscription === null
                        ? null
                        : planNameOf(currentSubscription.planId),
                targetPlanName: planNameOf(input.targetPlanId),
            })

            return {
                account,
                currentSubscription,
                currentPerSeatMinor,
                currentPriceFound,
                targetPerSeatMinor: targetPrice.amountMinor,
                targetLimits,
                periodStart: period.start,
                periodEnd: period.end,
                proration,
                currentUsage,
                refusal,
            }
        })
    }
}

export type BillingSelfServeServiceShape = BillingSelfServeServiceImpl

export class BillingSelfServeService extends Context.Service<
    BillingSelfServeService,
    BillingSelfServeServiceShape
>()('bff/BillingSelfServeService') {
    static readonly live = BillingSelfServeServiceImpl
}
