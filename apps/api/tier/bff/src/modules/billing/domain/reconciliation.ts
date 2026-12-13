import type {
    BillingInvoiceLine,
    BillingInvoiceReconciliation,
    BillingMetric,
    BillingReconciliationLine,
} from '@deployer/bff-contracts/modules/billing'
import type { MeteringBucket } from '@deployer/runtime-contracts'

import { floorMinor, taxMinor } from './money'

/**
 * Usage-to-invoice reconciliation (`D07`), pure: replay each stored invoice
 * line against the stored metering facts and say, per line, whether the
 * replay explains the amount.
 *
 * ── WHY `explained` REQUIRES THREE AGREEMENTS ──────────────────────────────
 * A line is explained only when (1) metering rows exist for its
 * project/environment/metric in the invoice window, (2) their summed
 * quantity equals the quantity frozen on the line, and (3) replaying
 * `metered ÷ unitSize × unitPrice` (the same integer arithmetic the rating
 * path uses, CPU micro-scaling included) reproduces the line amount. Any
 * one failing is `unexplained` with a named reason; `fullyReconciled` is
 * therefore false the moment one line cannot be replayed. A rate that
 * changed mid-window (another sheet for the same currency/metric priced
 * differently overlapping the window) also breaks the replay: the frozen
 * line cannot be attributed to a single rate.
 *
 * ── WHY TAX CAN BE EXPLAINED WITHOUT METERING, AND SUBSCRIPTION CANNOT ─────
 * The tax line replays from the invoice header alone (`subtotal × taxRateBps`,
 * floored — the `taxMinor` convention). Subscription/adjustment lines have
 * no metered dimension, so there is nothing to replay them against in
 * metering facts; they are reported unexplained (`not_a_usage_line`) rather
 * than dressed up as usage. Storage byte-seconds likewise: metering stores
 * a maximum byte count per bucket, not byte-seconds, so no storage figure
 * can be replayed (the rating path's `storage:not_integrated` stance).
 */

export type ReconciliationSheet = {
    readonly id: string
    readonly currency: string
    readonly effectiveFrom: Date
    readonly effectiveTo: Date | null
    readonly rates: readonly {
        readonly metric: BillingMetric
        readonly unitSize: number
        readonly priceMinor: number
    }[]
}

/** A contract line plus the sheet citation the row mapper leaves off. */
export type ReconciliationLineInput = BillingInvoiceLine & {
    readonly priceSheetId?: string | null
    readonly priceSheetRateId?: string | null
}

export type ReconciliationInput = {
    readonly invoice: {
        readonly id: string
        readonly number: string
        readonly currency: string
        readonly periodStart: Date
        readonly periodEnd: Date
        readonly priceSheetId: string | null
        readonly subtotalMinor: number
        readonly taxRateBps: number
        readonly taxBehavior: 'exclusive' | 'inclusive'
    }
    readonly lines: readonly ReconciliationLineInput[]
    /** Null = metering could not be read for this window (unavailable). */
    readonly buckets: readonly MeteringBucket[] | null
    readonly sheets: readonly ReconciliationSheet[]
    readonly generatedAt: Date
}

function meteredQuantityFor(
    bucket: MeteringBucket,
    metric: BillingMetric
): number {
    switch (metric) {
        case 'cpu_core_seconds':
            return bucket.cpuCoreSeconds
        case 'memory_byte_seconds':
            return bucket.memoryByteSeconds
        case 'egress_bytes':
            return bucket.networkTxBytes
        case 'storage_byte_seconds':
            return 0
    }
}

/** Replay `quantity ÷ unitSize × unitPrice` with the rating arithmetic. */
export function replayAmount(
    metric: BillingMetric,
    quantity: number,
    unitSize: number,
    unitPriceMinor: number
): number | null {
    if (!Number.isFinite(quantity) || quantity < 0) return null
    if (!Number.isSafeInteger(unitSize) || unitSize <= 0) return null
    if (!Number.isSafeInteger(unitPriceMinor) || unitPriceMinor < 0) return null
    if (metric === 'cpu_core_seconds') {
        const micro = Math.round(quantity * 1_000_000)
        if (!Number.isSafeInteger(micro)) return null
        const amount = floorMinor(
            BigInt(micro) * BigInt(unitPriceMinor),
            BigInt(unitSize) * 1_000_000n
        )
        return Number.isSafeInteger(Number(amount)) ? Number(amount) : null
    }
    if (!Number.isSafeInteger(quantity)) return null
    const amount = floorMinor(
        BigInt(quantity) * BigInt(unitPriceMinor),
        BigInt(unitSize)
    )
    return Number.isSafeInteger(Number(amount)) ? Number(amount) : null
}

function quantitiesMatch(metered: number, frozen: number): boolean {
    const tolerance = Math.max(1e-6, Math.abs(frozen) * 1e-9)
    return Math.abs(metered - frozen) <= tolerance
}

function priceSheetRefOf(
    line: ReconciliationLineInput,
    invoicePriceSheetId: string | null
): string | null {
    const sheetId = line.priceSheetId ?? invoicePriceSheetId
    if (sheetId === null) return null
    return line.priceSheetRateId == null
        ? `price_sheet:${sheetId}`
        : `price_sheet:${sheetId}/rate:${line.priceSheetRateId}`
}

function reconcileUsageLine(
    input: ReconciliationInput,
    line: ReconciliationLineInput
): BillingReconciliationLine {
    const { invoice } = input
    const base: Omit<
        BillingReconciliationLine,
        | 'meteredQuantity'
        | 'computedAmountMinor'
        | 'arithmetic'
        | 'status'
        | 'reason'
    > = {
        invoiceLineId: line.id,
        description: line.description,
        kind: line.kind,
        unit: line.unit,
        rateMinorPerUnit: line.unitPriceMinor,
        unitSize: line.unitSize,
        priceSheetRef: priceSheetRefOf(line, invoice.priceSheetId),
        window: {
            from: invoice.periodStart.toISOString(),
            to: invoice.periodEnd.toISOString(),
        },
        amountMinor: line.amountMinor,
    }
    const unexplained = (
        reason: string,
        extra: Partial<BillingReconciliationLine> = {}
    ): BillingReconciliationLine => ({
        ...base,
        meteredQuantity: null,
        computedAmountMinor: null,
        arithmetic: null,
        status: 'unexplained',
        reason,
        ...extra,
    })

    if (line.metric === null) {
        return unexplained(
            'missing_metric: this usage line names no metered dimension'
        )
    }
    if (line.metric === 'storage_byte_seconds') {
        return unexplained(
            'storage_not_metered_as_byte_seconds: metering stores a maximum byte count, not byte-seconds'
        )
    }
    if (input.buckets === null) {
        return unexplained(
            'metering_unavailable: the metering read for this window did not answer'
        )
    }
    if (line.unitPriceMinor === null || line.unitSize === null) {
        return unexplained(
            'missing_rate_on_line: the line carries no unit price or unit size to replay'
        )
    }

    const matching = input.buckets.filter(
        (bucket) =>
            bucket.sampleCount > 0 &&
            (line.projectId === null || bucket.projectId === line.projectId) &&
            (line.environment === null ||
                bucket.environment === line.environment) &&
            new Date(bucket.bucketStart) >= invoice.periodStart &&
            new Date(bucket.bucketStart) < invoice.periodEnd
    )
    if (matching.length === 0) {
        return unexplained(
            'no_matching_metering_rows: no sampled metering buckets match this line in the invoice window'
        )
    }

    const meteredQuantity = matching.reduce(
        (sum, bucket) =>
            sum + meteredQuantityFor(bucket, line.metric as BillingMetric),
        0
    )

    // A different sheet for the same currency pricing this metric
    // differently while overlapping the window breaks single-rate replay.
    const ownSheetId = line.priceSheetId ?? invoice.priceSheetId
    for (const sheet of input.sheets) {
        if (sheet.currency !== invoice.currency) continue
        if (ownSheetId !== null && sheet.id === ownSheetId) continue
        const overlaps =
            sheet.effectiveFrom < invoice.periodEnd &&
            (sheet.effectiveTo === null ||
                sheet.effectiveTo > invoice.periodStart)
        if (!overlaps) continue
        const rate = sheet.rates.find((r) => r.metric === line.metric)
        if (rate === undefined) continue
        if (
            rate.priceMinor !== line.unitPriceMinor ||
            rate.unitSize !== line.unitSize
        ) {
            return unexplained(
                `rate_changed_mid_window: price sheet ${sheet.id} priced ${line.metric} at ${String(rate.priceMinor)} minor per ${String(rate.unitSize)} during the invoice window`,
                { meteredQuantity }
            )
        }
    }

    const computedAmountMinor = replayAmount(
        line.metric,
        meteredQuantity,
        line.unitSize,
        line.unitPriceMinor
    )
    const arithmetic = `${String(meteredQuantity)} ${line.metric} / ${String(line.unitSize)} × ${String(line.unitPriceMinor)} = ${computedAmountMinor === null ? 'uncomputable' : String(computedAmountMinor)} ${invoice.currency} (line amount ${String(line.amountMinor)})`
    if (computedAmountMinor === null) {
        return unexplained(
            'precision: the metered quantity cannot be priced exactly',
            {
                meteredQuantity,
                arithmetic,
            }
        )
    }
    if (!quantitiesMatch(meteredQuantity, line.quantity)) {
        return unexplained(
            `quantity_mismatch: metering sums to ${String(meteredQuantity)} but the line froze ${String(line.quantity)}`,
            { meteredQuantity, computedAmountMinor, arithmetic }
        )
    }
    if (computedAmountMinor !== line.amountMinor) {
        return unexplained(
            `amount_mismatch: replaying the rate gives ${String(computedAmountMinor)} but the line amount is ${String(line.amountMinor)}`,
            { meteredQuantity, computedAmountMinor, arithmetic }
        )
    }
    return {
        ...base,
        meteredQuantity,
        computedAmountMinor,
        arithmetic,
        status: 'explained',
        reason: null,
    }
}

function reconcileTaxLine(
    input: ReconciliationInput,
    line: BillingInvoiceLine
): BillingReconciliationLine {
    const { invoice } = input
    const base: BillingReconciliationLine = {
        invoiceLineId: line.id,
        description: line.description,
        kind: line.kind,
        meteredQuantity: null,
        unit: line.unit,
        rateMinorPerUnit: null,
        unitSize: null,
        priceSheetRef: null,
        window: {
            from: invoice.periodStart.toISOString(),
            to: invoice.periodEnd.toISOString(),
        },
        arithmetic: null,
        amountMinor: line.amountMinor,
        computedAmountMinor: null,
        status: 'unexplained',
        reason: null,
    }
    if (invoice.taxBehavior === 'inclusive') {
        return {
            ...base,
            reason: 'inclusive_tax_not_rechecked: inclusive tax cannot be replayed from the exclusive subtotal alone',
        }
    }
    const computed = taxMinor(invoice.subtotalMinor, invoice.taxRateBps)
    const arithmetic = `${String(invoice.subtotalMinor)} × ${String(invoice.taxRateBps)} bps = ${String(computed)} ${invoice.currency} (line amount ${String(line.amountMinor)})`
    if (computed !== line.amountMinor) {
        return {
            ...base,
            computedAmountMinor: computed,
            arithmetic,
            reason: `amount_mismatch: replaying the tax rate gives ${String(computed)} but the line amount is ${String(line.amountMinor)}`,
        }
    }
    return {
        ...base,
        computedAmountMinor: computed,
        arithmetic,
        status: 'explained',
    }
}

export function reconcileInvoice(
    input: ReconciliationInput
): BillingInvoiceReconciliation {
    const lines: BillingReconciliationLine[] = input.lines.map((line) => {
        if (line.kind === 'usage') return reconcileUsageLine(input, line)
        if (line.kind === 'tax') return reconcileTaxLine(input, line)
        return {
            invoiceLineId: line.id,
            description: line.description,
            kind: line.kind,
            meteredQuantity: null,
            unit: line.unit,
            rateMinorPerUnit: line.unitPriceMinor,
            unitSize: line.unitSize,
            priceSheetRef: priceSheetRefOf(line, input.invoice.priceSheetId),
            window: {
                from: input.invoice.periodStart.toISOString(),
                to: input.invoice.periodEnd.toISOString(),
            },
            arithmetic: null,
            amountMinor: line.amountMinor,
            computedAmountMinor: null,
            status: 'unexplained',
            reason: 'not_a_usage_line: subscription and adjustment lines have no metered quantity to replay',
        }
    })
    return {
        invoiceId: input.invoice.id,
        number: input.invoice.number,
        currency: input.invoice
            .currency as BillingInvoiceReconciliation['currency'],
        periodStart: input.invoice.periodStart.toISOString(),
        periodEnd: input.invoice.periodEnd.toISOString(),
        lines,
        fullyReconciled:
            lines.length > 0 &&
            lines.every((line) => line.status === 'explained'),
        generatedAt: input.generatedAt.toISOString(),
    }
}
