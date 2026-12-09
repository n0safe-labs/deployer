import type {
    BillingBudgetPeriod,
    BillingBudgetScope,
    BillingBudgetState,
    BillingInvoiceLineKind,
    BillingInvoiceStatus,
    BillingMetric,
    BillingPlanInterval,
    BillingPlanPrice,
    BillingProvider,
    BillingShowbackReport,
    BillingSubscriptionStatus,
} from '@deployer/bff-contracts/modules/billing'

import { formatMinor } from './model'

/** The three windows the billing screens offer; identity and the BFF accept the same literals. */
export type BillingRange = BillingShowbackReport['range']
export type ShowbackGroup = BillingShowbackReport['groupBy']

export const BILLING_RANGES: readonly {
    value: BillingRange
    label: string
}[] = [
    { value: '7d', label: '7 days' },
    { value: '30d', label: '30 days' },
    { value: '90d', label: '90 days' },
]

export const SHOWBACK_GROUPS: readonly {
    value: ShowbackGroup
    label: string
}[] = [
    { value: 'project', label: 'Project' },
    { value: 'cost_centre', label: 'Cost centre' },
    { value: 'environment', label: 'Environment' },
]

export function rangeLabel(range: BillingRange): string {
    return BILLING_RANGES.find((entry) => entry.value === range)?.label ?? range
}

export function groupLabel(groupBy: ShowbackGroup): string {
    return (
        SHOWBACK_GROUPS.find((entry) => entry.value === groupBy)?.label ??
        groupBy
    )
}

/** `not_checked` is its own word: it is not a healthy "under budget". */
export const BUDGET_STATE_LABELS: Record<BillingBudgetState, string> = {
    under: 'Under budget',
    warning: 'Warning',
    exceeded: 'Over budget',
    not_checked: 'Not checked',
}

export const BUDGET_SCOPE_LABELS: Record<BillingBudgetScope, string> = {
    organization: 'The whole organization',
    project: 'One project',
    cost_centre: 'One cost centre',
}

export const BUDGET_PERIOD_LABELS: Record<BillingBudgetPeriod, string> = {
    monthly: 'Monthly',
    quarterly: 'Quarterly',
    annual: 'Annual',
}

export const INVOICE_STATUS_LABELS: Record<BillingInvoiceStatus, string> = {
    draft: 'Draft',
    open: 'Open',
    past_due: 'Past due',
    paid: 'Paid',
    void: 'Void',
    uncollectible: 'Uncollectible',
}

export const INVOICE_LINE_KIND_LABELS: Record<BillingInvoiceLineKind, string> =
    {
        usage: 'Usage',
        subscription: 'Subscription',
        adjustment: 'Adjustment',
        tax: 'Tax',
    }

export const SUBSCRIPTION_STATUS_LABELS: Record<
    BillingSubscriptionStatus,
    string
> = {
    incomplete: 'Incomplete',
    trialing: 'Trialing',
    active: 'Active',
    past_due: 'Past due',
    unpaid: 'Unpaid',
    paused: 'Paused',
    canceled: 'Canceled',
}

export const PROVIDER_LABELS: Record<BillingProvider, string> = {
    manual: 'Manual / offline',
    stripe: 'Stripe',
}

export const PLAN_INTERVAL_LABELS: Record<BillingPlanInterval, string> = {
    month: 'per month',
    year: 'per year',
}

export const METRIC_LABELS: Record<BillingMetric, string> = {
    cpu_core_seconds: 'CPU',
    memory_byte_seconds: 'Memory',
    egress_bytes: 'Egress',
    storage_byte_seconds: 'Storage',
}

/** The unit labels and denominators the draft-sheet form starts from. */
export const METRIC_UNIT_DEFAULTS: Record<
    BillingMetric,
    { unit: string; unitSize: number }
> = {
    cpu_core_seconds: { unit: 'core-hour', unitSize: 3600 },
    memory_byte_seconds: { unit: 'GiB-hour', unitSize: 3600 * 1024 ** 3 },
    egress_bytes: { unit: 'GB', unitSize: 1_000_000_000 },
    storage_byte_seconds: { unit: 'GiB-hour', unitSize: 3600 * 1024 ** 3 },
}

export const PRICE_SHEET_STATUS_LABELS = {
    draft: 'Draft',
    active: 'Active',
    archived: 'Archived',
} as const

/** `$12.00 per month`; the price list a plan carries for one currency. */
export function planPriceLabel(price: BillingPlanPrice): string {
    const amount = formatMinor(price.amountMinor, price.currency) ?? ''
    return `${amount} ${PLAN_INTERVAL_LABELS[price.interval]}`
}
