'use client'

import { Download, FileDown } from 'lucide-react'

import type { BillingInvoiceDetail } from '@deployer/bff-contracts/modules/billing'
import {
    Button,
    DataTable,
    EmptyState,
    InlineAlert,
    KeyValueList,
    Num,
    ReadError,
    Sheet,
    SheetContent,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import {
    INVOICE_LINE_KIND_LABELS,
    INVOICE_STATUS_LABELS,
    PROVIDER_LABELS,
} from '@/domains/usage/billing/labels'
import {
    formatMinor,
    invoiceStatusTone,
    type MissingTaxIdentityView,
} from '@/domains/usage/billing/model'

import { PdfRefusalAlert } from './pdf-refusal'
import { InvoiceReconciliation } from './reconciliation'

function taxRateLabel(bps: number): string {
    const percent = bps / 100
    return `${percent % 1 === 0 ? String(percent) : percent.toFixed(2)}%`
}

/**
 * One invoice: its lines, its status history and its dunning attempts. The
 * transitions shown depend on the status AND the provider, because a
 * provider-managed invoice is settled by the webhook, not by a button here.
 */
export function InvoiceSheet({
    invoice,
    loading,
    failed,
    pending,
    exporting,
    downloadingPdf,
    pdfRefusal,
    onRetryRead,
    onClose,
    onIssue,
    onMarkPaid,
    onRetryPayment,
    onVoid,
    onMarkUncollectible,
    onExport,
    onDownloadPdf,
}: {
    invoice: BillingInvoiceDetail | undefined
    loading: boolean
    failed: boolean
    pending: boolean
    exporting: boolean
    downloadingPdf: boolean
    pdfRefusal: MissingTaxIdentityView | null
    onRetryRead: () => void
    onClose: () => void
    onIssue: () => void
    onMarkPaid: () => void
    onRetryPayment: () => void
    onVoid: () => void
    onMarkUncollectible: () => void
    onExport: () => void
    onDownloadPdf: () => void
}) {
    const manual = invoice?.provider === 'manual'
    const settled =
        invoice !== undefined &&
        (invoice.status === 'paid' ||
            invoice.status === 'void' ||
            invoice.status === 'uncollectible')
    const canCollect =
        invoice?.status === 'open' || invoice?.status === 'past_due'

    return (
        <Sheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
        >
            <SheetContent
                title={
                    invoice === undefined
                        ? 'Invoice'
                        : `Invoice ${invoice.number}`
                }
                description="What was billed, its status history and every dunning attempt."
                size="lg"
                footer={
                    <Button
                        onClick={() => {
                            onClose()
                        }}
                    >
                        Close
                    </Button>
                }
            >
                {loading && invoice === undefined ? (
                    <p className="text-muted-foreground text-sm">
                        Reading the invoice…
                    </p>
                ) : failed && invoice === undefined ? (
                    <ReadError what="the invoice" onRetry={onRetryRead} />
                ) : invoice === undefined ? null : (
                    <div className="space-y-6">
                        <KeyValueList
                            items={[
                                {
                                    label: 'Status',
                                    value: (
                                        <StatusMark
                                            tone={invoiceStatusTone(
                                                invoice.status
                                            )}
                                            word={
                                                INVOICE_STATUS_LABELS[
                                                    invoice.status
                                                ]
                                            }
                                        />
                                    ),
                                },
                                {
                                    label: 'Provider',
                                    value: PROVIDER_LABELS[invoice.provider],
                                },
                                {
                                    label: 'Period',
                                    value: `${invoice.periodStart.slice(0, 10)} → ${invoice.periodEnd.slice(0, 10)}`,
                                },
                                {
                                    label: 'Issued',
                                    value:
                                        invoice.issuedAt === null ? null : (
                                            <Time value={invoice.issuedAt} />
                                        ),
                                },
                                {
                                    label: 'Due',
                                    value:
                                        invoice.dueAt === null ? null : (
                                            <Time value={invoice.dueAt} />
                                        ),
                                },
                                {
                                    label: 'Paid',
                                    value:
                                        invoice.paidAt === null ? null : (
                                            <Time value={invoice.paidAt} />
                                        ),
                                    hidden: invoice.paidAt === null,
                                },
                                {
                                    label: 'Tax',
                                    value: `${taxRateLabel(invoice.taxRateBps)} · ${invoice.taxBehavior}${
                                        invoice.taxReverseCharge
                                            ? ' · reverse charge'
                                            : ''
                                    }`,
                                },
                                {
                                    label: 'Subtotal',
                                    value: formatMinor(
                                        invoice.subtotalMinor,
                                        invoice.currency
                                    ),
                                },
                                {
                                    label: 'Tax',
                                    value: formatMinor(
                                        invoice.taxMinor,
                                        invoice.currency
                                    ),
                                },
                                {
                                    label: 'Total',
                                    value: formatMinor(
                                        invoice.totalMinor,
                                        invoice.currency
                                    ),
                                },
                                {
                                    label: 'Amount due',
                                    value: formatMinor(
                                        invoice.amountDueMinor,
                                        invoice.currency
                                    ),
                                },
                                {
                                    label: 'Notes',
                                    value: invoice.notes,
                                },
                            ]}
                        />

                        {manual && invoice.status !== 'draft' ? (
                            <InlineAlert title="Manual invoice">
                                Manual invoice: no payment was taken by the
                                platform. Mark it paid only after the money
                                arrived outside the console.
                            </InlineAlert>
                        ) : null}
                        {!manual && invoice.status !== 'draft' ? (
                            <InlineAlert tone="info" title="Provider invoice">
                                A Stripe-managed invoice is paid by the provider
                                webhook. “Mark paid” is not offered here; retry
                                records a new collection attempt.
                            </InlineAlert>
                        ) : null}
                        {pdfRefusal === null ? null : (
                            <PdfRefusalAlert refusal={pdfRefusal} />
                        )}

                        <div className="flex flex-wrap gap-2">
                            {invoice.status === 'draft' ? (
                                <Button
                                    variant="primary"
                                    loading={pending}
                                    onClick={onIssue}
                                >
                                    Issue invoice
                                </Button>
                            ) : null}
                            {canCollect && manual ? (
                                <Button
                                    variant="primary"
                                    loading={pending}
                                    onClick={onMarkPaid}
                                >
                                    Mark paid
                                </Button>
                            ) : null}
                            {canCollect && !manual ? (
                                <Button
                                    variant="secondary"
                                    loading={pending}
                                    onClick={onRetryPayment}
                                >
                                    Retry payment
                                </Button>
                            ) : null}
                            {canCollect && manual ? (
                                <Button
                                    variant="secondary"
                                    disabled={pending}
                                    onClick={onRetryPayment}
                                >
                                    Record a retry
                                </Button>
                            ) : null}
                            {!settled ? (
                                <Button
                                    variant="quiet"
                                    disabled={pending}
                                    onClick={onVoid}
                                >
                                    Void invoice
                                </Button>
                            ) : null}
                            {canCollect ? (
                                <Button
                                    variant="quiet"
                                    disabled={pending}
                                    onClick={onMarkUncollectible}
                                >
                                    Mark uncollectible
                                </Button>
                            ) : null}
                            <Button
                                variant="secondary"
                                iconStart={<FileDown aria-hidden />}
                                loading={downloadingPdf}
                                onClick={onDownloadPdf}
                            >
                                Download PDF
                            </Button>
                            <Button
                                variant="secondary"
                                iconStart={<Download aria-hidden />}
                                loading={exporting}
                                onClick={onExport}
                            >
                                Export CSV
                            </Button>
                        </div>

                        <section className="space-y-2">
                            <h3 className="font-display text-lg font-semibold">
                                Lines
                            </h3>
                            <DataTable
                                caption={`Lines of invoice ${invoice.number}`}
                                rows={invoice.lines}
                                getRowId={(line) => line.id}
                                maxHeight="none"
                                columns={[
                                    {
                                        id: 'description',
                                        header: 'Line',
                                        primary: true,
                                        cell: (line) => line.description,
                                    },
                                    {
                                        id: 'kind',
                                        header: 'Kind',
                                        cell: (line) =>
                                            INVOICE_LINE_KIND_LABELS[line.kind],
                                    },
                                    {
                                        id: 'quantity',
                                        header: 'Quantity',
                                        align: 'end',
                                        cell: (line) => (
                                            <span>
                                                <Num value={line.quantity} />
                                                {line.unit === null
                                                    ? ''
                                                    : ` ${line.unit}`}
                                            </span>
                                        ),
                                    },
                                    {
                                        id: 'amount',
                                        header: 'Amount',
                                        align: 'end',
                                        cell: (line) => (
                                            <span className="font-medium">
                                                {formatMinor(
                                                    line.amountMinor,
                                                    line.currency
                                                )}
                                            </span>
                                        ),
                                    },
                                ]}
                                empty={
                                    <EmptyState
                                        title="No line"
                                        hint="A draft with no line bills nothing."
                                    />
                                }
                            />
                        </section>

                        <InvoiceReconciliation invoiceId={invoice.id} />

                        <section className="space-y-2">
                            <h3 className="font-display text-lg font-semibold">
                                Status history
                            </h3>
                            {invoice.events.length === 0 ? (
                                <p className="text-muted-foreground text-sm">
                                    No transition recorded yet.
                                </p>
                            ) : (
                                <ul className="divide-border divide-y">
                                    {invoice.events.map((event) => (
                                        <li
                                            key={event.id}
                                            className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2 first:pt-0 last:pb-0"
                                        >
                                            <span className="text-sm">
                                                {event.fromStatus === null
                                                    ? 'Created'
                                                    : `${event.fromStatus} → ${event.toStatus}`}
                                            </span>
                                            <span className="text-muted-foreground text-xs">
                                                {event.actor}
                                                {event.reason === null
                                                    ? ''
                                                    : ` · ${event.reason}`}
                                            </span>
                                            <span className="text-muted-foreground ml-auto text-xs">
                                                <Time value={event.createdAt} />
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </section>

                        <section className="space-y-2">
                            <h3 className="font-display text-lg font-semibold">
                                Dunning
                            </h3>
                            {invoice.dunning.length === 0 ? (
                                <p className="text-muted-foreground text-sm">
                                    No collection attempt was recorded.
                                </p>
                            ) : (
                                <ul className="divide-border divide-y">
                                    {invoice.dunning.map((attempt) => (
                                        <li
                                            key={attempt.id}
                                            className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2 first:pt-0 last:pb-0"
                                        >
                                            <span className="text-sm">
                                                Attempt {attempt.attemptNumber}
                                            </span>
                                            <span className="text-muted-foreground text-xs">
                                                {attempt.status}
                                                {attempt.error === null
                                                    ? ''
                                                    : ` · ${attempt.error}`}
                                            </span>
                                            <span className="text-muted-foreground ml-auto text-xs">
                                                {attempt.attemptedAt ===
                                                null ? (
                                                    attempt.scheduledFor ===
                                                    null ? null : (
                                                        <span>
                                                            Scheduled{' '}
                                                            <Time
                                                                value={
                                                                    attempt.scheduledFor
                                                                }
                                                            />
                                                        </span>
                                                    )
                                                ) : (
                                                    <Time
                                                        value={
                                                            attempt.attemptedAt
                                                        }
                                                    />
                                                )}
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </section>
                    </div>
                )}
            </SheetContent>
        </Sheet>
    )
}
