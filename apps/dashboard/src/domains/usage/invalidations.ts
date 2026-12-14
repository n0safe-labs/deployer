import { defineInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { billing } from './billing/client'
import { usageEndpoints } from './endpoints'

/** The whole billing scope: a write on one surface moves the derived reads. */
const BILLING_KEYS = () => [billing.key()]

/** The whole usage scope (the screen reads consumption/reports/schedules together). */
const USAGE_KEYS = () => [orpc.usage.key()]

/**
 * Root invalidations covering BOTH usage surfaces.
 *
 * `reportFile`, `billingShowbackExportCsv` and `billingInvoicesExportCsv`
 * deliberately have NO entry: they download bytes and write nothing, exactly
 * as before the trio migration.
 */
export const usageInvalidations = defineInvalidations(usageEndpoints, {
    reportGenerate: USAGE_KEYS,
    reportDelete: USAGE_KEYS,
    scheduleCreate: USAGE_KEYS,
    scheduleUpdate: USAGE_KEYS,
    scheduleDelete: USAGE_KEYS,
    billingPriceSheetsCreate: BILLING_KEYS,
    billingPriceSheetsUpdate: BILLING_KEYS,
    billingPriceSheetsActivate: BILLING_KEYS,
    billingPriceSheetsArchive: BILLING_KEYS,
    billingCostCentresCreate: BILLING_KEYS,
    billingCostCentresUpdate: BILLING_KEYS,
    billingCostCentresRemove: BILLING_KEYS,
    billingCostCentresAssign: BILLING_KEYS,
    billingCostCentresUnassign: BILLING_KEYS,
    billingBudgetsCreate: BILLING_KEYS,
    billingBudgetsUpdate: BILLING_KEYS,
    billingBudgetsRemove: BILLING_KEYS,
    billingBudgetsEvaluate: BILLING_KEYS,
    billingAccountsCreate: BILLING_KEYS,
    billingAccountsUpdate: BILLING_KEYS,
    billingPlansSetPrice: BILLING_KEYS,
    billingSubscriptionsChangePlan: BILLING_KEYS,
    billingSubscriptionsCancel: BILLING_KEYS,
    billingSubscriptionsResume: BILLING_KEYS,
    billingCheckoutCreate: BILLING_KEYS,
    billingInvoicesCreateDraft: BILLING_KEYS,
    billingInvoicesIssue: BILLING_KEYS,
    billingInvoicesMarkPaid: BILLING_KEYS,
    billingInvoicesVoid: BILLING_KEYS,
    billingInvoicesMarkUncollectible: BILLING_KEYS,
    billingInvoicesRetry: BILLING_KEYS,
})
