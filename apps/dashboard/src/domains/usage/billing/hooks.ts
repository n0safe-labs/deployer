'use client'

import { keepPreviousData } from '@tanstack/react-query'

import type {
    BillingAccountCreateInput,
    BillingAccountUpdateInput,
    BillingBudgetCreateInput,
    BillingBudgetUpdateInput,
    BillingCheckoutCreateInput,
    BillingCheckoutSession,
    BillingCostCentreAssignInput,
    BillingCostCentreCreateInput,
    BillingCostCentreUpdateInput,
    BillingFile,
    BillingInvoiceStatus,
    BillingPlanPriceInput,
    BillingPriceSheetCreateInput,
    BillingPriceSheetUpdateInput,
    BillingSubscription,
} from '@deployer/bff-contracts/modules/billing'

import { orpc } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

import { billing, billingClient } from './client'
import { csvDownloadName } from './model'

import type { BillingRange, ShowbackGroup } from './labels'

/**
 * Data hooks for the three billing screens.
 *
 * Every read goes through the standalone `billing` client (the contract is not
 * in the package barrel yet), and every write invalidates the whole billing
 * scope: a price-sheet change moves the showback costs, and an invoice change
 * moves the budget's observed amount. One scope is cheaper and safer than
 * guessing which derived read moved.
 */

const BILLING = () => [billing.key()]

/** Show the bytes the API returned as a file download. */
function downloadBillingFile(file: BillingFile): void {
    const url = URL.createObjectURL(
        new Blob([file.text], { type: file.mediaType })
    )
    const anchor = window.document.createElement('a')
    anchor.href = url
    anchor.download = csvDownloadName(file.filename)
    window.document.body.append(anchor)
    anchor.click()
    anchor.remove()
    URL.revokeObjectURL(url)
}

// ── Reads ────────────────────────────────────────────────────────────────────

/** The discovery payload: tenant currency, accepted currencies, providers and plans. */
export function useBillingMeta() {
    return useQuery({
        ...billing.meta.get.queryOptions(),
    })
}

export function usePriceSheets() {
    return useQuery({
        ...billing.priceSheets.list.queryOptions({ input: { query: {} } }),
        placeholderData: keepPreviousData,
    })
}

export function useCostCentres() {
    return useQuery({
        ...billing.costCentres.list.queryOptions(),
        placeholderData: keepPreviousData,
    })
}

export function useBudgets() {
    return useQuery({
        ...billing.budgets.list.queryOptions(),
        placeholderData: keepPreviousData,
    })
}

/** How each budget is doing in the window; `not_checked` is a real answer. */
export function useBudgetStatus(range: BillingRange) {
    return useQuery({
        ...billing.budgets.status.queryOptions({ input: { query: { range } } }),
        placeholderData: keepPreviousData,
    })
}

export function useBudgetAlerts(range: BillingRange) {
    return useQuery({
        ...billing.budgets.alerts.queryOptions({ input: { query: { range } } }),
        placeholderData: keepPreviousData,
    })
}

export function useShowback(range: BillingRange, groupBy: ShowbackGroup) {
    return useQuery({
        ...billing.showback.report.queryOptions({
            input: { query: { range, groupBy } },
        }),
        placeholderData: keepPreviousData,
    })
}

export function useBillingAccount() {
    return useQuery({
        ...billing.accounts.get.queryOptions(),
    })
}

export function useBillingSubscription() {
    return useQuery({
        ...billing.subscriptions.get.queryOptions(),
    })
}

export function usePaymentMethods() {
    return useQuery({
        ...billing.accounts.paymentMethods.queryOptions(),
        placeholderData: keepPreviousData,
    })
}

export function useInvoices(query: {
    status?: BillingInvoiceStatus
    offset: number
    limit: number
}) {
    return useQuery({
        ...billing.invoices.list.queryOptions({ input: { query } }),
        placeholderData: keepPreviousData,
    })
}

export function useInvoice(id: string | null) {
    return useQuery({
        ...billing.invoices.get.queryOptions({
            input: { query: { id: id ?? '' } },
        }),
        enabled: id !== null,
    })
}

/**
 * An invoice preview is a READ: it computes the same lines the draft would get
 * and writes nothing. It runs when the operator asks for a period (the form's
 * submit sets the period), not on every keystroke.
 */
export function useInvoicePreview(
    period: { periodStart: string; periodEnd: string } | null
) {
    return useQuery({
        ...billing.invoices.preview.queryOptions({
            input: {
                query: {
                    periodStart: period?.periodStart ?? '',
                    periodEnd: period?.periodEnd ?? '',
                },
            },
        }),
        enabled: period !== null,
    })
}

export function useCheckoutSession(id: string | null) {
    return useQuery({
        ...billing.checkout.get.queryOptions({
            input: { query: { id: id ?? '' } },
        }),
        enabled: id !== null,
    })
}

/**
 * The project picker's options for a cost-centre assignment or a budget, from
 * the same projects list every other settings screen reads.
 */
export function useProjectChoices() {
    const query = useQuery({
        ...orpc.projects.list.queryOptions({
            input: { query: { limit: 100, offset: 0 } },
        }),
        placeholderData: keepPreviousData,
    })
    const options = (query.data?.items ?? []).map((project) => ({
        value: project.id,
        label: project.name,
    }))
    return { query, options }
}

// ── Price sheets ─────────────────────────────────────────────────────────────

export function useCreatePriceSheet() {
    return useMutationToast({
        label: 'Create price sheet',
        success: 'Draft price sheet created',
        mutationFn: (input: BillingPriceSheetCreateInput) =>
            billingClient.priceSheets.create(input),
        invalidate: BILLING(),
    })
}

export function useUpdatePriceSheet() {
    return useMutationToast({
        label: 'Update price sheet',
        success: 'Price sheet updated',
        mutationFn: (input: BillingPriceSheetUpdateInput) =>
            billingClient.priceSheets.update(input),
        invalidate: BILLING(),
    })
}

export function useActivatePriceSheet() {
    return useMutationToast({
        label: 'Activate price sheet',
        success: 'Price sheet activated. New showback uses it.',
        mutationFn: (id: string) => billingClient.priceSheets.activate({ id }),
        invalidate: BILLING(),
    })
}

export function useArchivePriceSheet() {
    return useMutationToast({
        label: 'Archive price sheet',
        success: 'Price sheet archived',
        mutationFn: (id: string) => billingClient.priceSheets.archive({ id }),
        invalidate: BILLING(),
    })
}

// ── Cost centres ─────────────────────────────────────────────────────────────

export function useCreateCostCentre() {
    return useMutationToast({
        label: 'Create cost centre',
        success: 'Cost centre created',
        mutationFn: (input: BillingCostCentreCreateInput) =>
            billingClient.costCentres.create(input),
        invalidate: BILLING(),
    })
}

export function useUpdateCostCentre() {
    return useMutationToast({
        label: 'Update cost centre',
        success: 'Cost centre updated',
        mutationFn: (input: BillingCostCentreUpdateInput) =>
            billingClient.costCentres.update(input),
        invalidate: BILLING(),
    })
}

export function useRemoveCostCentre() {
    return useMutationToast({
        label: 'Remove cost centre',
        success: 'Cost centre removed',
        mutationFn: (id: string) => billingClient.costCentres.remove({ id }),
        invalidate: BILLING(),
    })
}

export function useAssignCostCentre() {
    return useMutationToast({
        label: 'Assign project',
        success: 'Project assigned to the cost centre',
        mutationFn: (input: BillingCostCentreAssignInput) =>
            billingClient.costCentres.assign(input),
        invalidate: BILLING(),
    })
}

export function useUnassignCostCentre() {
    return useMutationToast({
        label: 'Unassign project',
        success: 'Project unassigned',
        mutationFn: (assignmentId: string) =>
            billingClient.costCentres.unassign({ assignmentId }),
        invalidate: BILLING(),
    })
}

// ── Budgets ──────────────────────────────────────────────────────────────────

export function useCreateBudget() {
    return useMutationToast({
        label: 'Create budget',
        success: 'Budget created',
        mutationFn: (input: BillingBudgetCreateInput) =>
            billingClient.budgets.create(input),
        invalidate: BILLING(),
    })
}

export function useUpdateBudget() {
    return useMutationToast({
        label: 'Update budget',
        success: 'Budget updated',
        mutationFn: (input: BillingBudgetUpdateInput) =>
            billingClient.budgets.update(input),
        invalidate: BILLING(),
    })
}

export function useRemoveBudget() {
    return useMutationToast({
        label: 'Remove budget',
        success: 'Budget removed',
        mutationFn: (id: string) => billingClient.budgets.remove({ id }),
        invalidate: BILLING(),
    })
}

/** Recompute every budget for the window and record the alerts it crossed. */
export function useEvaluateBudgets() {
    return useMutationToast({
        label: 'Evaluate budgets',
        success: 'Budgets evaluated',
        mutationFn: (range: BillingRange) =>
            billingClient.budgets.evaluate({ range }),
        invalidate: BILLING(),
    })
}

// ── Account, subscription and checkout ───────────────────────────────────────

export function useCreateBillingAccount() {
    return useMutationToast({
        label: 'Create billing account',
        success: 'Billing account created',
        mutationFn: (input: BillingAccountCreateInput) =>
            billingClient.accounts.create(input),
        invalidate: BILLING(),
    })
}

export function useUpdateBillingAccount() {
    return useMutationToast({
        label: 'Update billing account',
        success: 'Billing account updated',
        mutationFn: (input: BillingAccountUpdateInput) =>
            billingClient.accounts.update(input),
        invalidate: BILLING(),
    })
}

// ── Plan prices ──────────────────────────────────────────────────────────────

/**
 * Set (or replace) one plan's price for one currency and interval. Checkout and
 * invoice preview read this row, so a plan with no price here cannot be sold.
 */
export function useSetPlanPrice() {
    return useMutationToast({
        label: 'Set plan price',
        success: 'Plan price saved',
        mutationFn: (input: BillingPlanPriceInput) =>
            billingClient.plans.setPrice(input),
        invalidate: BILLING(),
    })
}

export function useChangePlan(
    onChanged?: (subscription: BillingSubscription) => void
) {
    return useMutationToast({
        label: 'Change plan',
        success: 'Plan changed',
        mutationFn: (planId: string) =>
            billingClient.subscriptions.changePlan({ planId }),
        invalidate: BILLING(),
        onSuccess: (subscription) => {
            onChanged?.(subscription)
        },
    })
}

export function useCancelSubscription() {
    return useMutationToast({
        label: 'Cancel subscription',
        success: (subscription) =>
            subscription.cancelAtPeriodEnd
                ? 'Cancellation scheduled'
                : 'Subscription canceled',
        mutationFn: (atPeriodEnd: boolean) =>
            billingClient.subscriptions.cancel({ atPeriodEnd }),
        invalidate: BILLING(),
    })
}

export function useResumeSubscription() {
    return useMutationToast({
        label: 'Resume subscription',
        success: 'Subscription resumed',
        mutationFn: () => billingClient.subscriptions.resume({}),
        invalidate: BILLING(),
    })
}

export function useCreateCheckout(
    onCreated?: (session: BillingCheckoutSession) => void
) {
    return useMutationToast({
        label: 'Start checkout',
        success: 'Checkout session created',
        mutationFn: (input: BillingCheckoutCreateInput) =>
            billingClient.checkout.create(input),
        invalidate: BILLING(),
        onSuccess: (session) => {
            onCreated?.(session)
        },
    })
}

// ── Invoices ─────────────────────────────────────────────────────────────────

export function useCreateInvoiceDraft() {
    return useMutationToast({
        label: 'Create invoice draft',
        success: 'Invoice draft created',
        mutationFn: (input: {
            periodStart: string
            periodEnd: string
            taxRateBps?: number
            notes?: string
        }) => billingClient.invoices.createDraft(input),
        invalidate: BILLING(),
    })
}

export function useIssueInvoice() {
    return useMutationToast({
        label: 'Issue invoice',
        success: 'Invoice issued',
        mutationFn: (id: string) => billingClient.invoices.issue({ id }),
        invalidate: BILLING(),
    })
}

export function useMarkInvoicePaid() {
    return useMutationToast({
        label: 'Mark invoice paid',
        success: 'Invoice marked paid',
        mutationFn: (input: { id: string; note?: string }) =>
            billingClient.invoices.markPaid(input),
        invalidate: BILLING(),
    })
}

export function useVoidInvoice() {
    return useMutationToast({
        label: 'Void invoice',
        success: 'Invoice voided',
        mutationFn: (input: { id: string; reason: string }) =>
            billingClient.invoices.void(input),
        invalidate: BILLING(),
    })
}

export function useMarkInvoiceUncollectible() {
    return useMutationToast({
        label: 'Mark invoice uncollectible',
        success: 'Invoice marked uncollectible',
        mutationFn: (input: { id: string; reason: string }) =>
            billingClient.invoices.markUncollectible(input),
        invalidate: BILLING(),
    })
}

export function useRetryInvoice() {
    return useMutationToast({
        label: 'Retry payment',
        success: 'Retry attempt recorded',
        mutationFn: (id: string) => billingClient.invoices.retry({ id }),
        invalidate: BILLING(),
    })
}

// ── CSV exports ──────────────────────────────────────────────────────────────

export function useExportShowback() {
    return useMutationToast({
        label: 'Export showback',
        success: 'Showback exported',
        mutationFn: async (input: {
            range: BillingRange
            groupBy: ShowbackGroup
        }) => {
            downloadBillingFile(await billingClient.showback.exportCsv(input))
        },
    })
}

export function useExportInvoice() {
    return useMutationToast({
        label: 'Export invoice',
        success: 'Invoice exported',
        mutationFn: async (id: string) => {
            downloadBillingFile(await billingClient.invoices.exportCsv({ id }))
        },
    })
}
