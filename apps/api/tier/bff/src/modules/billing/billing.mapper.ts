import type {
    BillingAccount,
    BillingBudget,
    BillingBudgetAlert,
    BillingCheckoutSession,
    BillingCostCentre,
    BillingCostCentreAssignment,
    BillingDunningAttempt,
    BillingInvoice,
    BillingInvoiceDetail,
    BillingInvoiceEvent,
    BillingInvoiceLine,
    BillingInvoiceArtifact,
    BillingPaymentMethod,
    BillingPlanChange,
    BillingPriceSheet,
    BillingSubscription,
} from '@deployer/bff-contracts/modules/billing'
import { PROJECT_PLAN_CATALOG } from '@deployer/contracts-entities'
import type {
    BillingAccountRow,
    BillingCheckoutSessionRow,
    BillingPaymentMethodRow,
    BillingPlanPriceRow,
    BillingSubscriptionRow,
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

/**
 * Row-to-payload mapping for the billing screens.
 *
 * Kept in one place so a contract field is renamed once, and so a service never
 * grows a private shape the controller would have to second-guess. Dates become
 * ISO strings here, which is the only conversion the oRPC boundary needs.
 */

/** What a manual checkout tells the operator. Offline billing never takes a card. */
export const MANUAL_CHECKOUT_INSTRUCTIONS =
    'Offline billing: no payment was taken. An administrator activates the plan after the invoice is paid.'

function iso(value: Date | string): string {
    return value instanceof Date ? value.toISOString() : value
}

function planNameOf(planId: string): string {
    return (
        PROJECT_PLAN_CATALOG.find((plan) => plan.id === planId)?.name ?? planId
    )
}

export function toPriceSheet(
    sheet: PriceSheetRow,
    rates: readonly PriceSheetRateRow[]
): BillingPriceSheet {
    return {
        id: sheet.id,
        version: sheet.version,
        name: sheet.name,
        currency: sheet.currency,
        status: sheet.status,
        effectiveFrom: iso(sheet.effectiveFrom),
        effectiveTo: sheet.effectiveTo === null ? null : iso(sheet.effectiveTo),
        rates: rates.map((rate) => ({
            metric: rate.metric,
            unit: rate.unit,
            unitSize: rate.unitSize,
            priceMinor: rate.priceMinor,
        })),
        createdAt: iso(sheet.createdAt),
        updatedAt: iso(sheet.updatedAt),
    }
}

function toAssignment(
    row: CostCentreAssignmentRow
): BillingCostCentreAssignment {
    return {
        id: row.id,
        projectId: row.projectId,
        environment: row.environment,
        createdAt: iso(row.createdAt),
    }
}

export function toCostCentre(
    row: CostCentreRow,
    assignments: readonly CostCentreAssignmentRow[]
): BillingCostCentre {
    return {
        id: row.id,
        name: row.name,
        code: row.code,
        description: row.description,
        assignments: assignments.map(toAssignment),
        createdAt: iso(row.createdAt),
        updatedAt: iso(row.updatedAt),
    }
}

export function toBudget(row: BudgetRow): BillingBudget {
    return {
        id: row.id,
        name: row.name,
        scope: row.scope,
        projectId: row.projectId,
        costCentreId: row.costCentreId,
        environment: row.environment,
        amountMinor: row.amountMinor,
        currency: row.currency,
        period: row.period,
        thresholds: [...row.thresholds].sort((left, right) => left - right),
        notifyEmails: [...row.notifyEmails],
        enabled: row.enabled,
        createdAt: iso(row.createdAt),
        updatedAt: iso(row.updatedAt),
    }
}

export function toBudgetAlert(row: BudgetAlertRow): BillingBudgetAlert {
    return {
        id: row.id,
        budgetId: row.budgetId,
        periodStart: iso(row.periodStart),
        periodEnd: iso(row.periodEnd),
        thresholdPercent: row.thresholdPercent,
        observedAmountMinor: row.observedAmountMinor,
        currency: row.currency,
        status: row.status,
        createdAt: iso(row.createdAt),
    }
}

export function toAccount(row: BillingAccountRow): BillingAccount {
    return {
        id: row.id,
        displayName: row.displayName,
        billingEmail: row.billingEmail,
        currency: row.currency,
        status: row.status,
        provider: row.provider,
        taxId: row.taxId,
        taxRateBps: row.taxRateBps,
        taxExempt: row.taxExempt,
        address: row.address,
        createdAt: iso(row.createdAt),
        updatedAt: iso(row.updatedAt),
    }
}

export function toPaymentMethod(
    row: BillingPaymentMethodRow
): BillingPaymentMethod {
    return {
        id: row.id,
        provider: row.provider,
        type: row.type,
        brand: row.brand,
        last4: row.last4,
        expMonth: row.expMonth,
        expYear: row.expYear,
        isDefault: row.isDefault,
    }
}

export function toSubscription(
    row: BillingSubscriptionRow
): BillingSubscription {
    return {
        id: row.id,
        planId: row.planId,
        planName: planNameOf(row.planId),
        status: row.status,
        provider: row.provider,
        currentPeriodStart:
            row.currentPeriodStart === null
                ? null
                : iso(row.currentPeriodStart),
        currentPeriodEnd:
            row.currentPeriodEnd === null ? null : iso(row.currentPeriodEnd),
        cancelAtPeriodEnd: row.cancelAtPeriodEnd,
        canceledAt: row.canceledAt === null ? null : iso(row.canceledAt),
        trialEndsAt: row.trialEndsAt === null ? null : iso(row.trialEndsAt),
        createdAt: iso(row.createdAt),
        updatedAt: iso(row.updatedAt),
    }
}

export function toCheckoutSession(
    row: BillingCheckoutSessionRow
): BillingCheckoutSession {
    const manual = row.provider === 'manual'
    return {
        id: row.id,
        planId: row.planId,
        provider: row.provider,
        status: row.status,
        url: row.url,
        amountMinor: row.amountMinor,
        currency: row.currency,
        manual,
        instructions: manual ? MANUAL_CHECKOUT_INSTRUCTIONS : null,
        expiresAt: row.expiresAt === null ? null : iso(row.expiresAt),
        createdAt: iso(row.createdAt),
    }
}

export function toPlanPrice(row: BillingPlanPriceRow) {
    return {
        planId: row.planId,
        currency: row.currency,
        amountMinor: row.amountMinor,
        interval: row.interval,
    }
}

export function toInvoice(row: BillingInvoiceRow): BillingInvoice {
    return {
        id: row.id,
        number: row.number,
        status: row.status,
        currency: row.currency,
        subtotalMinor: row.subtotalMinor,
        taxMinor: row.taxMinor,
        totalMinor: row.totalMinor,
        amountPaidMinor: row.amountPaidMinor,
        amountDueMinor: row.amountDueMinor,
        taxRateBps: row.taxRateBps,
        taxBehavior: row.taxBehavior,
        taxReverseCharge: row.taxReverseCharge,
        periodStart: iso(row.periodStart),
        periodEnd: iso(row.periodEnd),
        issuedAt: row.issuedAt === null ? null : iso(row.issuedAt),
        dueAt: row.dueAt === null ? null : iso(row.dueAt),
        paidAt: row.paidAt === null ? null : iso(row.paidAt),
        voidedAt: row.voidedAt === null ? null : iso(row.voidedAt),
        provider: row.provider,
        notes: row.notes,
        createdAt: iso(row.createdAt),
        updatedAt: iso(row.updatedAt),
    }
}

export function toInvoiceLine(row: BillingInvoiceLineRow): BillingInvoiceLine {
    return {
        id: row.id,
        kind: row.kind,
        description: row.description,
        metric: row.metric,
        quantity: row.quantity,
        unit: row.unit,
        unitSize: row.unitSize,
        unitPriceMinor: row.unitPriceMinor,
        amountMinor: row.amountMinor,
        currency: row.currency,
        projectId: row.projectId,
        environment: row.environment,
        costCentreId: row.costCentreId,
    }
}

export function toInvoiceEvent(
    row: BillingInvoiceEventRow
): BillingInvoiceEvent {
    return {
        id: row.id,
        fromStatus: row.fromStatus,
        toStatus: row.toStatus,
        actor: row.actor,
        reason: row.reason,
        createdAt: iso(row.createdAt),
    }
}

export function toDunningAttempt(
    row: BillingDunningAttemptRow
): BillingDunningAttempt {
    return {
        id: row.id,
        attemptNumber: row.attemptNumber,
        status: row.status,
        scheduledFor: row.scheduledFor === null ? null : iso(row.scheduledFor),
        attemptedAt: row.attemptedAt === null ? null : iso(row.attemptedAt),
        nextRetryAt: row.nextRetryAt === null ? null : iso(row.nextRetryAt),
        error: row.error,
    }
}

export function toPlanChange(row: BillingPlanChangeRow): BillingPlanChange {
    return {
        id: row.id,
        billingAccountId: row.billingAccountId,
        fromPlanId: row.fromPlanId,
        toPlanId: row.toPlanId,
        fromSeats: row.fromSeats,
        toSeats: row.toSeats,
        proratedChargeMinor: row.proratedChargeMinor,
        currency: row.currency as BillingPlanChange['currency'],
        effectiveAt: iso(row.effectiveAt),
        provider: row.provider,
        auditRef: row.auditRef,
        createdAt: iso(row.createdAt),
    }
}

export function toInvoiceArtifact(
    row: BillingInvoiceArtifactRow
): BillingInvoiceArtifact {
    return {
        id: row.id,
        invoiceId: row.invoiceId,
        number: row.number,
        filename: row.filename,
        mediaType: 'application/pdf',
        byteLength: row.byteLength,
        sha256: row.sha256,
        createdAt: iso(row.createdAt),
        updatedAt: iso(row.updatedAt),
    }
}

export function toInvoiceDetail(
    invoice: BillingInvoiceRow,
    lines: readonly BillingInvoiceLineRow[],
    events: readonly BillingInvoiceEventRow[],
    dunning: readonly BillingDunningAttemptRow[]
): BillingInvoiceDetail {
    return {
        ...toInvoice(invoice),
        lines: lines.map(toInvoiceLine),
        events: events.map(toInvoiceEvent),
        dunning: dunning.map(toDunningAttempt),
    }
}
