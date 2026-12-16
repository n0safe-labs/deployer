import { orpc } from '@/lib/orpc'

import { billing } from './billing/client'

/**
 * The usage domain's oRPC endpoints, flat-aliased — BOTH surfaces in one root:
 *
 * - the main `orpc.usage.*` ops (`usage/hooks.ts`), and
 * - the standalone billing client's nested utils (`usage/billing/hooks.ts`),
 *   flattened here (`billingPriceSheetsList: billing.priceSheets.list`, …)
 *   because `billingContract` is not in the app contract yet. The nested
 *   `billing` utils keep their `.queryOptions()` / `.call()` shapes; only the
 *   names are flattened.
 *
 * `projectsList` is a cross-domain read for the billing project picker.
 */
export const usageEndpoints = {
    // ── main usage ──────────────────────────────────────────────────────────
    get: orpc.usage.get,
    reportGenerate: orpc.usage.reportGenerate,
    reportDelete: orpc.usage.reportDelete,
    reportFile: orpc.usage.reportFile,
    scheduleCreate: orpc.usage.scheduleCreate,
    scheduleUpdate: orpc.usage.scheduleUpdate,
    scheduleDelete: orpc.usage.scheduleDelete,
    // ── runtime-app usage ───────────────────────────────────────────────────
    runtimeUsageGet: orpc.runtimeApp.usage.get,
    // ── billing (nested utils, flattened) ───────────────────────────────────
    billingMetaGet: billing.meta.get,
    billingPriceSheetsList: billing.priceSheets.list,
    billingPriceSheetsCreate: billing.priceSheets.create,
    billingPriceSheetsUpdate: billing.priceSheets.update,
    billingPriceSheetsActivate: billing.priceSheets.activate,
    billingPriceSheetsArchive: billing.priceSheets.archive,
    billingCostCentresList: billing.costCentres.list,
    billingCostCentresCreate: billing.costCentres.create,
    billingCostCentresUpdate: billing.costCentres.update,
    billingCostCentresRemove: billing.costCentres.remove,
    billingCostCentresAssign: billing.costCentres.assign,
    billingCostCentresUnassign: billing.costCentres.unassign,
    billingBudgetsList: billing.budgets.list,
    billingBudgetsStatus: billing.budgets.status,
    billingBudgetsAlerts: billing.budgets.alerts,
    billingBudgetsCreate: billing.budgets.create,
    billingBudgetsUpdate: billing.budgets.update,
    billingBudgetsRemove: billing.budgets.remove,
    billingBudgetsEvaluate: billing.budgets.evaluate,
    billingShowbackReport: billing.showback.report,
    billingShowbackExportCsv: billing.showback.exportCsv,
    billingAccountsGet: billing.accounts.get,
    billingAccountsPaymentMethods: billing.accounts.paymentMethods,
    billingAccountsCreate: billing.accounts.create,
    billingAccountsUpdate: billing.accounts.update,
    billingSubscriptionsGet: billing.subscriptions.get,
    billingSubscriptionsChangePlan: billing.subscriptions.changePlan,
    billingSubscriptionsCancel: billing.subscriptions.cancel,
    billingSubscriptionsResume: billing.subscriptions.resume,
    billingPlansSetPrice: billing.plans.setPrice,
    billingCheckoutGet: billing.checkout.get,
    billingCheckoutCreate: billing.checkout.create,
    billingInvoicesList: billing.invoices.list,
    billingInvoicesGet: billing.invoices.get,
    billingInvoicesPreview: billing.invoices.preview,
    billingInvoicesCreateDraft: billing.invoices.createDraft,
    billingInvoicesIssue: billing.invoices.issue,
    billingInvoicesMarkPaid: billing.invoices.markPaid,
    billingInvoicesVoid: billing.invoices.void,
    billingInvoicesMarkUncollectible: billing.invoices.markUncollectible,
    billingInvoicesRetry: billing.invoices.retry,
    billingInvoicesExportCsv: billing.invoices.exportCsv,
    // ── cross-domain ────────────────────────────────────────────────────────
    projectsList: orpc.projects.list,
} as const

export type UsageEndpoints = typeof usageEndpoints
