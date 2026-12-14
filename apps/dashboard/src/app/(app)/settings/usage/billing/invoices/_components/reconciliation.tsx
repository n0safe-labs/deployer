'use client'

import type { BillingReconciliationLine } from '@deployer/bff-contracts/modules/billing'
import {
    Disclosure,
    EmptyState,
    InlineAlert,
    KeyValueList,
    Num,
    StatusMark,
    errorMessage,
} from '@deployer/ui/dashboard'

import { useInvoiceReconciliation } from '@/domains/usage/billing/hooks'
import { RECONCILIATION_STATUS_LABELS } from '@/domains/usage/billing/labels'
import {
    formatMinor,
    reconciliationRateLabel,
    reconciliationWindowLabel,
} from '@/domains/usage/billing/model'

function LineDetails({
    line,
    currency,
}: {
    line: BillingReconciliationLine
    currency: string
}) {
    const rateLabel = reconciliationRateLabel(line, currency)
    return (
        <div className="space-y-3">
            <KeyValueList
                items={[
                    {
                        label: 'Metered quantity',
                        value:
                            line.meteredQuantity === null ? null : (
                                <span>
                                    <Num value={line.meteredQuantity} />
                                    {line.unit === null ? '' : ` ${line.unit}`}
                                </span>
                            ),
                        hidden: line.meteredQuantity === null,
                    },
                    {
                        label: 'Rate',
                        value: rateLabel,
                        hidden: rateLabel === null,
                    },
                    {
                        label: 'Price sheet',
                        value: line.priceSheetRef,
                        hidden: line.priceSheetRef === null,
                    },
                    {
                        label: 'Window',
                        value: reconciliationWindowLabel(line),
                    },
                    {
                        label: 'Arithmetic',
                        value:
                            line.arithmetic === null ? null : (
                                <span className="font-mono">
                                    {line.arithmetic}
                                </span>
                            ),
                        hidden: line.arithmetic === null,
                    },
                    {
                        label: 'Amount',
                        value:
                            formatMinor(line.amountMinor, currency) ??
                            'Not priced',
                    },
                    {
                        label: 'Recomputed amount',
                        value:
                            line.computedAmountMinor === null
                                ? null
                                : (formatMinor(
                                      line.computedAmountMinor,
                                      currency
                                  ) ?? 'Not priced'),
                        hidden:
                            line.computedAmountMinor === null ||
                            line.computedAmountMinor === line.amountMinor,
                    },
                    {
                        label: 'Status',
                        value: (
                            <StatusMark
                                tone={
                                    line.status === 'explained'
                                        ? 'live'
                                        : 'fault'
                                }
                                word={RECONCILIATION_STATUS_LABELS[line.status]}
                            />
                        ),
                    },
                ]}
            />
            {line.status === 'unexplained' ? (
                <InlineAlert tone="warn" title="Unexplained line">
                    {line.reason ??
                        'The backend did not explain this line against the stored metering.'}
                </InlineAlert>
            ) : null}
        </div>
    )
}

/**
 * Usage-to-invoice reconciliation for one invoice: every line expands to the
 * metered quantity, rate and price-sheet reference, the metering window, the
 * backend's own arithmetic and the billed amount. The banner follows the
 * backend's `fullyReconciled` flag exactly — a partial result is shown as
 * partial, with the unexplained count, and never as fully reconciled.
 */
export function InvoiceReconciliation({ invoiceId }: { invoiceId: string }) {
    const reconciliation = useInvoiceReconciliation(invoiceId)
    const data = reconciliation.data
    const unexplainedCount =
        data?.lines.filter((line) => line.status === 'unexplained').length ?? 0

    return (
        <section className="space-y-2">
            <h3 className="font-display text-lg font-semibold">
                Reconciliation
            </h3>
            {reconciliation.isError && data === undefined ? (
                <InlineAlert tone="warn" title="Reconciliation unavailable">
                    {errorMessage(reconciliation.error)}
                </InlineAlert>
            ) : data === undefined ? (
                <p className="text-muted-foreground text-sm">
                    Reconciling the invoice against stored metering…
                </p>
            ) : (
                <div className="space-y-3">
                    {data.fullyReconciled ? (
                        <InlineAlert tone="info" title="Fully reconciled">
                            Every line is explained against the stored metering
                            rollups and the price sheet that rated them.
                        </InlineAlert>
                    ) : (
                        <InlineAlert tone="danger" title="Not fully reconciled">
                            {unexplainedCount === 0
                                ? 'The backend does not report this invoice as fully reconciled. Treat the lines below as unverified until every line is explained.'
                                : `This invoice is not fully reconciled: ${String(unexplainedCount)} of ${String(data.lines.length)} line${data.lines.length === 1 ? '' : 's'} unexplained. Unexplained lines are shown as billed and are not verified against metering.`}
                        </InlineAlert>
                    )}

                    {data.lines.length === 0 ? (
                        <EmptyState
                            title="No reconciliation lines"
                            hint="The backend returned no metered lines for this invoice."
                        />
                    ) : (
                        <div className="space-y-2">
                            {data.lines.map((line) => (
                                <Disclosure
                                    key={line.invoiceLineId}
                                    title={
                                        <span className="flex flex-wrap items-center gap-2">
                                            <span>{line.description}</span>
                                            <StatusMark
                                                tone={
                                                    line.status === 'explained'
                                                        ? 'live'
                                                        : 'fault'
                                                }
                                                word={
                                                    RECONCILIATION_STATUS_LABELS[
                                                        line.status
                                                    ]
                                                }
                                            />
                                        </span>
                                    }
                                    meta={
                                        formatMinor(
                                            line.amountMinor,
                                            data.currency
                                        ) ?? 'Not priced'
                                    }
                                >
                                    <LineDetails
                                        line={line}
                                        currency={data.currency}
                                    />
                                </Disclosure>
                            ))}
                        </div>
                    )}
                </div>
            )}
        </section>
    )
}
