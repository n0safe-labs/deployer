'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'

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
    BillingPlanChange,
    BillingPlanChangeInput,
    BillingPlanPriceInput,
    BillingPriceSheetCreateInput,
    BillingPriceSheetUpdateInput,
    BillingSubscription,
} from '@deployer/bff-contracts/modules/billing'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query/tanstack'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { usageEndpoints } from '../endpoints'
import { usageInvalidations } from '../invalidations'
import { billing } from './client'
import { csvDownloadName, decodePdfFileText, pdfDownloadName } from './model'

import type { BillingRange, ShowbackGroup } from './labels'

/**
 * Data hooks for the three billing screens.
 *
 * Every read goes through the standalone billing client (the contract is not
 * in the package barrel yet), flat-aliased in the usage root `endpoints.ts`,
 * and every write invalidates the whole billing scope: a price-sheet change
 * moves the showback costs, and an invoice change moves the budget's observed
 * amount. One scope is cheaper and safer than guessing which derived read
 * moved.
 */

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
        ...usageEndpoints.billingMetaGet.queryOptions(),
    })
}

export function usePriceSheets() {
    return useQuery({
        ...usageEndpoints.billingPriceSheetsList.queryOptions({
            input: { query: {} },
        }),
        placeholderData: keepPreviousData,
    })
}

export function useCostCentres() {
    return useQuery({
        ...usageEndpoints.billingCostCentresList.queryOptions(),
        placeholderData: keepPreviousData,
    })
}

export function useBudgets() {
    return useQuery({
        ...usageEndpoints.billingBudgetsList.queryOptions(),
        placeholderData: keepPreviousData,
    })
}

/** How each budget is doing in the window; `not_checked` is a real answer. */
export function useBudgetStatus(range: BillingRange) {
    return useQuery({
        ...usageEndpoints.billingBudgetsStatus.queryOptions({
            input: { query: { range } },
        }),
        placeholderData: keepPreviousData,
    })
}

export function useBudgetAlerts(range: BillingRange) {
    return useQuery({
        ...usageEndpoints.billingBudgetsAlerts.queryOptions({
            input: { query: { range } },
        }),
        placeholderData: keepPreviousData,
    })
}

export function useShowback(range: BillingRange, groupBy: ShowbackGroup) {
    return useQuery({
        ...usageEndpoints.billingShowbackReport.queryOptions({
            input: { query: { range, groupBy } },
        }),
        placeholderData: keepPreviousData,
    })
}

export function useBillingAccount() {
    return useQuery({
        ...usageEndpoints.billingAccountsGet.queryOptions(),
    })
}

export function useBillingSubscription() {
    return useQuery({
        ...usageEndpoints.billingSubscriptionsGet.queryOptions(),
    })
}

export function usePaymentMethods() {
    return useQuery({
        ...usageEndpoints.billingAccountsPaymentMethods.queryOptions(),
        placeholderData: keepPreviousData,
    })
}

export function useInvoices(query: {
    status?: BillingInvoiceStatus
    offset: number
    limit: number
}) {
    return useQuery({
        ...usageEndpoints.billingInvoicesList.queryOptions({
            input: { query },
        }),
        placeholderData: keepPreviousData,
    })
}

export function useInvoice(id: string | null) {
    return useQuery({
        ...usageEndpoints.billingInvoicesGet.queryOptions({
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
        ...usageEndpoints.billingInvoicesPreview.queryOptions({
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
        ...usageEndpoints.billingCheckoutGet.queryOptions({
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
        ...usageEndpoints.projectsList.queryOptions({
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
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        usageEndpoints,
        usageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Create price sheet',
        success: 'Draft price sheet created',
        mutationFn: (input: BillingPriceSheetCreateInput) =>
            usageEndpoints.billingPriceSheetsCreate.call(input),
        onSuccess:
            enhanced.billingPriceSheetsCreate.withInvalidationOnSuccess?.(
                () => {}
            ),
    })
}

export function useUpdatePriceSheet() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        usageEndpoints,
        usageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Update price sheet',
        success: 'Price sheet updated',
        mutationFn: (input: BillingPriceSheetUpdateInput) =>
            usageEndpoints.billingPriceSheetsUpdate.call(input),
        onSuccess:
            enhanced.billingPriceSheetsUpdate.withInvalidationOnSuccess?.(
                () => {}
            ),
    })
}

export function useActivatePriceSheet() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        usageEndpoints,
        usageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Activate price sheet',
        success: 'Price sheet activated. New showback uses it.',
        mutationFn: (id: string) =>
            usageEndpoints.billingPriceSheetsActivate.call({ id }),
        onSuccess:
            enhanced.billingPriceSheetsActivate.withInvalidationOnSuccess?.(
                () => {}
            ),
    })
}

export function useArchivePriceSheet() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        usageEndpoints,
        usageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Archive price sheet',
        success: 'Price sheet archived',
        mutationFn: (id: string) =>
            usageEndpoints.billingPriceSheetsArchive.call({ id }),
        onSuccess:
            enhanced.billingPriceSheetsArchive.withInvalidationOnSuccess?.(
                () => {}
            ),
    })
}

// ── Cost centres ─────────────────────────────────────────────────────────────

export function useCreateCostCentre() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        usageEndpoints,
        usageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Create cost centre',
        success: 'Cost centre created',
        mutationFn: (input: BillingCostCentreCreateInput) =>
            usageEndpoints.billingCostCentresCreate.call(input),
        onSuccess:
            enhanced.billingCostCentresCreate.withInvalidationOnSuccess?.(
                () => {}
            ),
    })
}

export function useUpdateCostCentre() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        usageEndpoints,
        usageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Update cost centre',
        success: 'Cost centre updated',
        mutationFn: (input: BillingCostCentreUpdateInput) =>
            usageEndpoints.billingCostCentresUpdate.call(input),
        onSuccess:
            enhanced.billingCostCentresUpdate.withInvalidationOnSuccess?.(
                () => {}
            ),
    })
}

export function useRemoveCostCentre() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        usageEndpoints,
        usageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Remove cost centre',
        success: 'Cost centre removed',
        mutationFn: (id: string) =>
            usageEndpoints.billingCostCentresRemove.call({ id }),
        onSuccess:
            enhanced.billingCostCentresRemove.withInvalidationOnSuccess?.(
                () => {}
            ),
    })
}

export function useAssignCostCentre() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        usageEndpoints,
        usageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Assign project',
        success: 'Project assigned to the cost centre',
        mutationFn: (input: BillingCostCentreAssignInput) =>
            usageEndpoints.billingCostCentresAssign.call(input),
        onSuccess:
            enhanced.billingCostCentresAssign.withInvalidationOnSuccess?.(
                () => {}
            ),
    })
}

export function useUnassignCostCentre() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        usageEndpoints,
        usageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Unassign project',
        success: 'Project unassigned',
        mutationFn: (assignmentId: string) =>
            usageEndpoints.billingCostCentresUnassign.call({ assignmentId }),
        onSuccess:
            enhanced.billingCostCentresUnassign.withInvalidationOnSuccess?.(
                () => {}
            ),
    })
}

// ── Budgets ──────────────────────────────────────────────────────────────────

export function useCreateBudget() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        usageEndpoints,
        usageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Create budget',
        success: 'Budget created',
        mutationFn: (input: BillingBudgetCreateInput) =>
            usageEndpoints.billingBudgetsCreate.call(input),
        onSuccess: enhanced.billingBudgetsCreate.withInvalidationOnSuccess?.(
            () => {}
        ),
    })
}

export function useUpdateBudget() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        usageEndpoints,
        usageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Update budget',
        success: 'Budget updated',
        mutationFn: (input: BillingBudgetUpdateInput) =>
            usageEndpoints.billingBudgetsUpdate.call(input),
        onSuccess: enhanced.billingBudgetsUpdate.withInvalidationOnSuccess?.(
            () => {}
        ),
    })
}

export function useRemoveBudget() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        usageEndpoints,
        usageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Remove budget',
        success: 'Budget removed',
        mutationFn: (id: string) =>
            usageEndpoints.billingBudgetsRemove.call({ id }),
        onSuccess: enhanced.billingBudgetsRemove.withInvalidationOnSuccess?.(
            () => {}
        ),
    })
}

/** Recompute every budget for the window and record the alerts it crossed. */
export function useEvaluateBudgets() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        usageEndpoints,
        usageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Evaluate budgets',
        success: 'Budgets evaluated',
        mutationFn: (range: BillingRange) =>
            usageEndpoints.billingBudgetsEvaluate.call({ range }),
        onSuccess: enhanced.billingBudgetsEvaluate.withInvalidationOnSuccess?.(
            () => {}
        ),
    })
}

// ── Account, subscription and checkout ───────────────────────────────────────

export function useCreateBillingAccount() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        usageEndpoints,
        usageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Create billing account',
        success: 'Billing account created',
        mutationFn: (input: BillingAccountCreateInput) =>
            usageEndpoints.billingAccountsCreate.call(input),
        onSuccess: enhanced.billingAccountsCreate.withInvalidationOnSuccess?.(
            () => {}
        ),
    })
}

export function useUpdateBillingAccount() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        usageEndpoints,
        usageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Update billing account',
        success: 'Billing account updated',
        mutationFn: (input: BillingAccountUpdateInput) =>
            usageEndpoints.billingAccountsUpdate.call(input),
        onSuccess: enhanced.billingAccountsUpdate.withInvalidationOnSuccess?.(
            () => {}
        ),
    })
}

// ── Plan prices ──────────────────────────────────────────────────────────────

/**
 * Set (or replace) one plan's price for one currency and interval. Checkout and
 * invoice preview read this row, so a plan with no price here cannot be sold.
 */
export function useSetPlanPrice() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        usageEndpoints,
        usageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Set plan price',
        success: 'Plan price saved',
        mutationFn: (input: BillingPlanPriceInput) =>
            usageEndpoints.billingPlansSetPrice.call(input),
        onSuccess: enhanced.billingPlansSetPrice.withInvalidationOnSuccess?.(
            () => {}
        ),
    })
}

export function useChangePlan(
    onChanged?: (subscription: BillingSubscription) => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        usageEndpoints,
        usageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Change plan',
        success: 'Plan changed',
        mutationFn: (planId: string) =>
            usageEndpoints.billingSubscriptionsChangePlan.call({ planId }),
        onSuccess:
            enhanced.billingSubscriptionsChangePlan.withInvalidationOnSuccess?.(
                (subscription) => {
                    onChanged?.(subscription as BillingSubscription)
                }
            ),
    })
}

export function useCancelSubscription() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        usageEndpoints,
        usageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Cancel subscription',
        success: (subscription) =>
            subscription.cancelAtPeriodEnd
                ? 'Cancellation scheduled'
                : 'Subscription canceled',
        mutationFn: (atPeriodEnd: boolean) =>
            usageEndpoints.billingSubscriptionsCancel.call({ atPeriodEnd }),
        onSuccess:
            enhanced.billingSubscriptionsCancel.withInvalidationOnSuccess?.(
                () => {}
            ),
    })
}

export function useResumeSubscription() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        usageEndpoints,
        usageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Resume subscription',
        success: 'Subscription resumed',
        mutationFn: () => usageEndpoints.billingSubscriptionsResume.call({}),
        onSuccess:
            enhanced.billingSubscriptionsResume.withInvalidationOnSuccess?.(
                () => {}
            ),
    })
}

export function useCreateCheckout(
    onCreated?: (session: BillingCheckoutSession) => void
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        usageEndpoints,
        usageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Start checkout',
        success: 'Checkout session created',
        mutationFn: (input: BillingCheckoutCreateInput) =>
            usageEndpoints.billingCheckoutCreate.call(input),
        onSuccess: enhanced.billingCheckoutCreate.withInvalidationOnSuccess?.(
            (session) => {
                onCreated?.(session as BillingCheckoutSession)
            }
        ),
    })
}

// ── Invoices ─────────────────────────────────────────────────────────────────

export function useCreateInvoiceDraft() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        usageEndpoints,
        usageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Create invoice draft',
        success: 'Invoice draft created',
        mutationFn: (input: {
            periodStart: string
            periodEnd: string
            taxRateBps?: number
            notes?: string
        }) => usageEndpoints.billingInvoicesCreateDraft.call(input),
        onSuccess:
            enhanced.billingInvoicesCreateDraft.withInvalidationOnSuccess?.(
                () => {}
            ),
    })
}

export function useIssueInvoice() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        usageEndpoints,
        usageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Issue invoice',
        success: 'Invoice issued',
        mutationFn: (id: string) =>
            usageEndpoints.billingInvoicesIssue.call({ id }),
        onSuccess: enhanced.billingInvoicesIssue.withInvalidationOnSuccess?.(
            () => {}
        ),
    })
}

export function useMarkInvoicePaid() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        usageEndpoints,
        usageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Mark invoice paid',
        success: 'Invoice marked paid',
        mutationFn: (input: { id: string; note?: string }) =>
            usageEndpoints.billingInvoicesMarkPaid.call(input),
        onSuccess: enhanced.billingInvoicesMarkPaid.withInvalidationOnSuccess?.(
            () => {}
        ),
    })
}

export function useVoidInvoice() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        usageEndpoints,
        usageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Void invoice',
        success: 'Invoice voided',
        mutationFn: (input: { id: string; reason: string }) =>
            usageEndpoints.billingInvoicesVoid.call(input),
        onSuccess: enhanced.billingInvoicesVoid.withInvalidationOnSuccess?.(
            () => {}
        ),
    })
}

export function useMarkInvoiceUncollectible() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        usageEndpoints,
        usageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Mark invoice uncollectible',
        success: 'Invoice marked uncollectible',
        mutationFn: (input: { id: string; reason: string }) =>
            usageEndpoints.billingInvoicesMarkUncollectible.call(input),
        onSuccess:
            enhanced.billingInvoicesMarkUncollectible.withInvalidationOnSuccess?.(
                () => {}
            ),
    })
}

export function useRetryInvoice() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        usageEndpoints,
        usageInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Retry payment',
        success: 'Retry attempt recorded',
        mutationFn: (id: string) =>
            usageEndpoints.billingInvoicesRetry.call({ id }),
        onSuccess: enhanced.billingInvoicesRetry.withInvalidationOnSuccess?.(
            () => {}
        ),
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
            downloadBillingFile(
                await usageEndpoints.billingShowbackExportCsv.call(input)
            )
        },
    })
}

export function useExportInvoice() {
    return useMutationToast({
        label: 'Export invoice',
        success: 'Invoice exported',
        mutationFn: async (id: string) => {
            downloadBillingFile(
                await usageEndpoints.billingInvoicesExportCsv.call({ id })
            )
        },
    })
}

// ── D07 self-serve: plan/seat preview + apply, history, PDF, reconciliation ──
//
// These read the standalone billing client directly (`billing.plans.*`,
// `billing.invoices.pdf|reconciliation`) because the flattened aliases in
// `domains/usage/endpoints.ts` are a manager-owned barrel; the nested utils
// keep the same `.call()`/`.queryOptions()` shapes. Every write invalidates
// the whole billing scope (`billing.key()`), the same rule as the hooks
// above. No polling: preview and PDF are operator-triggered mutations, the
// history and reconciliation are plain reads.

/**
 * The prorated preview for a plan/seat change: stored-price reading only, it
 * writes nothing. A `refusal` in the reply predicts the typed apply refusal
 * exactly; the screen renders it instead of offering a confirm that cannot
 * succeed.
 */
export function usePreviewPlanChange() {
    return useMutationToast({
        label: 'Preview plan change',
        success: 'Preview calculated',
        mutationFn: (input: BillingPlanChangeInput) =>
            billing.plans.previewChange.call({ query: input }),
    })
}

/**
 * Apply a previewed plan/seat change. A downgrade below current usage comes
 * back as the typed `CONFLICT` refusal (`error.data.exceeding`); the screen
 * parses it with `planChangeExceedsFromUnknown`.
 */
export function useApplyPlanChange(
    onApplied?: (record: BillingPlanChange) => void
) {
    return useMutationToast({
        label: 'Apply plan change',
        success: 'Plan change applied',
        invalidate: [billing.key()],
        mutationFn: (input: BillingPlanChangeInput) =>
            billing.plans.applyChange.call(input),
        onSuccess: (record) => {
            onApplied?.(record)
        },
    })
}

/** The applied plan-change history (newest first), one page. */
export function usePlanChangeHistory() {
    return useQuery({
        ...billing.plans.changeHistory.queryOptions({
            input: { query: { offset: 0, limit: 100 } },
        }),
        placeholderData: keepPreviousData,
    })
}

/** One invoice's usage-to-invoice reconciliation lines. */
export function useInvoiceReconciliation(id: string | null) {
    return useQuery({
        ...billing.invoices.reconciliation.queryOptions({
            input: { query: { id: id ?? '' } },
        }),
        enabled: id !== null,
    })
}

function savePdfBlob(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob)
    const anchor = window.document.createElement('a')
    anchor.href = url
    anchor.download = filename
    window.document.body.append(anchor)
    anchor.click()
    anchor.remove()
    URL.revokeObjectURL(url)
}

/**
 * Download one invoice's PDF. The contract procedure renders and stores the
 * document and returns its bytes base64-encoded (`contentBase64`); decoding
 * them saves the exact PDF. A missing seller/buyer tax identity throws the
 * typed `FAILED_DEPENDENCY` refusal, which the screen parses with
 * `missingTaxIdentityFromUnknown` — no blank-identity PDF is ever saved.
 */
export function useDownloadInvoicePdf() {
    return useMutationToast({
        label: 'Download invoice PDF',
        success: 'Invoice PDF downloaded',
        mutationFn: async (id: string) => {
            const pdf = await billing.invoices.pdf.call({ id })
            savePdfBlob(
                new Blob([decodePdfFileText(pdf.contentBase64)], {
                    type: pdf.mediaType,
                }),
                pdfDownloadName(pdf.filename)
            )
        },
    })
}
