'use client'

import { FilePlus2 } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'

import type {
    BillingInvoice,
    BillingInvoicePreview,
    BillingInvoiceStatus,
} from '@deployer/bff-contracts/modules/billing'
import {
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    Field,
    FormSheet,
    NotChecked,
    Num,
    PageFrame,
    PageHeader,
    Pagination,
    Panel,
    ReadError,
    Select,
    StatusMark,
    TextInput,
    Time,
    clampOffset,
    rules,
    useFormState,
} from '@deployer/ui/dashboard'

import { useActiveOrganization } from '@/domains/organizations/hooks'
import {
    useCreateInvoiceDraft,
    useDownloadInvoicePdf,
    useExportInvoice,
    useInvoice,
    useInvoicePreview,
    useInvoices,
    useIssueInvoice,
    useMarkInvoicePaid,
    useMarkInvoiceUncollectible,
    useRetryInvoice,
    useVoidInvoice,
} from '@/domains/usage/billing/hooks'
import {
    INVOICE_LINE_KIND_LABELS,
    INVOICE_STATUS_LABELS,
} from '@/domains/usage/billing/labels'
import {
    formatMinor,
    invoiceStatusTone,
    missingTaxIdentityFromUnknown,
} from '@/domains/usage/billing/model'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'

import { TenantLine } from '../_components/tenant-line'

import { InvoiceSheet } from './_components/invoice-sheet'
import { PdfRefusalAlert } from './_components/pdf-refusal'

const INVOICE_STATUSES = Object.keys(
    INVOICE_STATUS_LABELS
) as BillingInvoiceStatus[]

const LIST = {
    status: param.oneOf<BillingInvoiceStatus | 'all'>(
        ['all', ...INVOICE_STATUSES],
        'all'
    ),
    offset: param.int(0, { min: 0 }),
    limit: param.int(20, { min: 1, max: 100 }),
}

function money(amountMinor: number | null, currency: string): ReactNode {
    const formatted = formatMinor(amountMinor, currency)
    return (
        formatted ?? <span className="text-muted-foreground">Not priced</span>
    )
}

function isoDay(date: Date): string {
    return date.toISOString().slice(0, 10)
}

/** The first day of this month through today: the billing period an operator usually previews. */
function defaultPeriod(): { periodStart: string; periodEnd: string } {
    const now = new Date()
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
    return { periodStart: isoDay(start), periodEnd: isoDay(now) }
}

function PreviewPeriodSheet({
    onPreview,
    onClose,
}: {
    onPreview: (period: { periodStart: string; periodEnd: string }) => void
    onClose: () => void
}) {
    const form = useFormState({
        initial: defaultPeriod(),
        rules: {
            periodStart: [rules.required('Choose the first day of the period')],
            periodEnd: [rules.required('Choose the last day of the period')],
        },
        validate: (values) =>
            values.periodEnd < values.periodStart
                ? { periodEnd: 'The period must end on or after its start' }
                : {},
    })

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title="Preview a billing period"
            description="The preview values the stored rollups with the active price sheet and adds tax. It writes nothing."
            submitLabel="Preview"
            onSubmit={form.submit((values) => {
                onPreview({
                    periodStart: values.periodStart,
                    periodEnd: values.periodEnd,
                })
                onClose()
            })}
        >
            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label="Period start"
                    error={form.error('periodStart')}
                    required
                >
                    <TextInput {...form.bind('periodStart')} type="date" mono />
                </Field>
                <Field
                    label="Period end"
                    error={form.error('periodEnd')}
                    required
                >
                    <TextInput {...form.bind('periodEnd')} type="date" mono />
                </Field>
            </div>
            <p className="text-muted-foreground text-sm">
                Manual invoice: no payment was taken by the platform. The draft
                is a record; mark it paid only after the money arrived outside
                the console.
            </p>
        </FormSheet>
    )
}

/**
 * Invoices and dunning.
 *
 * The transitions are buttons that say what they do. Void and uncollectible
 * ask first; mark paid is offered only on a manual invoice, because a
 * Stripe-managed invoice is settled by the provider's webhook.
 */
export default function BillingInvoicesPage() {
    const scope = useActiveOrganization()
    const { state, set } = useUrlState(LIST, { resetKeys: ['offset'] })

    const invoices = useInvoices({
        status: state.status === 'all' ? undefined : state.status,
        offset: state.offset,
        limit: state.limit,
    })
    const [selected, setSelected] = useState<string | null>(null)
    const detail = useInvoice(selected)
    const [previewOpen, setPreviewOpen] = useState(false)
    const [previewPeriod, setPreviewPeriod] = useState<{
        periodStart: string
        periodEnd: string
    } | null>(null)
    const preview = useInvoicePreview(previewPeriod)
    const [voidTarget, setVoidTarget] = useState<BillingInvoice | null>(null)
    const [uncollectibleTarget, setUncollectibleTarget] =
        useState<BillingInvoice | null>(null)
    const [reason, setReason] = useState('')

    const issue = useIssueInvoice()
    const markPaid = useMarkInvoicePaid()
    const retry = useRetryInvoice()
    const voidInvoice = useVoidInvoice()
    const markUncollectible = useMarkInvoiceUncollectible()
    const createDraft = useCreateInvoiceDraft()
    const exportInvoice = useExportInvoice()
    const downloadPdf = useDownloadInvoicePdf()
    const [pdfRefusalId, setPdfRefusalId] = useState<string | null>(null)
    const pdfRefusal =
        pdfRefusalId !== null && downloadPdf.isError
            ? missingTaxIdentityFromUnknown(downloadPdf.error)
            : null
    const downloadInvoicePdf = (id: string): void => {
        setPdfRefusalId(id)
        downloadPdf.mutate(id)
    }

    const rows = invoices.data?.invoices ?? []
    const total = invoices.data?.total ?? 0

    // A page past the end (an invoice was removed) goes back to the last page that exists.
    useEffect(() => {
        if (
            invoices.data?.invoices.length === 0 &&
            total > 0 &&
            state.offset > 0
        ) {
            set({ offset: clampOffset(state.offset, state.limit, total) })
        }
    }, [invoices.data, total, state.offset, state.limit, set])

    const detailPending =
        issue.pending ||
        markPaid.pending ||
        retry.pending ||
        voidInvoice.pending ||
        markUncollectible.pending

    return (
        <PageFrame>
            <PageHeader
                title="Invoices"
                description="Bills built from the stored metering rollups, their status history and their collection attempts. Creating an invoice here records it; no payment is taken by the console."
                meta={<TenantLine name={scope.active?.name ?? null} />}
                actions={
                    <Button
                        variant="secondary"
                        iconStart={<FilePlus2 aria-hidden />}
                        onClick={() => {
                            setPreviewOpen(true)
                        }}
                    >
                        Preview a period
                    </Button>
                }
            />

            {pdfRefusal === null || selected !== null ? null : (
                <PdfRefusalAlert refusal={pdfRefusal} />
            )}

            <Panel
                title="Invoices"
                description="Drafts are not collectible; an open invoice is issued and awaiting payment."
            >
                <DataTable
                    caption="Invoices"
                    rows={rows}
                    getRowId={(invoice) => invoice.id}
                    pending={invoices.isFetching}
                    error={
                        invoices.isError && invoices.data === undefined ? (
                            <ReadError
                                what="the invoices"
                                onRetry={() => void invoices.refetch()}
                            />
                        ) : undefined
                    }
                    toolbar={
                        <Select
                            aria-label="Filter by status"
                            value={state.status}
                            onValueChange={(value) => {
                                set({
                                    status: value as
                                        BillingInvoiceStatus | 'all',
                                })
                            }}
                            options={[
                                { value: 'all', label: 'All statuses' },
                                ...INVOICE_STATUSES.map((status) => ({
                                    value: status,
                                    label: INVOICE_STATUS_LABELS[status],
                                })),
                            ]}
                        />
                    }
                    columns={[
                        {
                            id: 'number',
                            header: 'Invoice',
                            primary: true,
                            cell: (invoice) => (
                                <span className="flex flex-col gap-0.5">
                                    <span className="font-medium">
                                        {invoice.number}
                                    </span>
                                    <span className="text-muted-foreground text-xs">
                                        {invoice.periodStart.slice(0, 10)} →{' '}
                                        {invoice.periodEnd.slice(0, 10)}
                                    </span>
                                </span>
                            ),
                        },
                        {
                            id: 'status',
                            header: 'Status',
                            cell: (invoice) => (
                                <StatusMark
                                    tone={invoiceStatusTone(invoice.status)}
                                    word={INVOICE_STATUS_LABELS[invoice.status]}
                                />
                            ),
                        },
                        {
                            id: 'total',
                            header: 'Total',
                            align: 'end',
                            cell: (invoice) => (
                                <span className="font-medium">
                                    {money(
                                        invoice.totalMinor,
                                        invoice.currency
                                    )}
                                </span>
                            ),
                        },
                        {
                            id: 'due',
                            header: 'Due',
                            align: 'end',
                            hideBelow: 'sm',
                            cell: (invoice) =>
                                invoice.dueAt === null ? (
                                    <span className="text-muted-foreground">
                                        —
                                    </span>
                                ) : (
                                    <Time value={invoice.dueAt} />
                                ),
                        },
                        {
                            id: 'issued',
                            header: 'Issued',
                            align: 'end',
                            hideBelow: 'md',
                            cell: (invoice) =>
                                invoice.issuedAt === null ? (
                                    <span className="text-muted-foreground">
                                        Not issued
                                    </span>
                                ) : (
                                    <Time value={invoice.issuedAt} />
                                ),
                        },
                    ]}
                    onRowClick={(invoice) => {
                        setSelected(invoice.id)
                    }}
                    rowActions={(invoice) => [
                        {
                            label: 'Open invoice',
                            onSelect: () => {
                                setSelected(invoice.id)
                            },
                        },
                        {
                            label: 'Download PDF',
                            onSelect: () => {
                                downloadInvoicePdf(invoice.id)
                            },
                        },
                        {
                            label: 'Export CSV',
                            onSelect: () => {
                                exportInvoice.mutate(invoice.id)
                            },
                        },
                    ]}
                    rowActionsLabel={(invoice) =>
                        `Actions for invoice ${invoice.number}`
                    }
                    empty={
                        <EmptyState
                            title="No invoice in this state"
                            hint="Preview a period to see what a draft would bill, then create it."
                            action={
                                <Button
                                    variant="secondary"
                                    onClick={() => {
                                        setPreviewOpen(true)
                                    }}
                                >
                                    Preview a period
                                </Button>
                            }
                        />
                    }
                    footer={
                        <Pagination
                            offset={state.offset}
                            limit={state.limit}
                            total={total}
                            disabled={invoices.isFetching}
                            onOffsetChange={(next) => {
                                set({ offset: next })
                            }}
                            onLimitChange={(limit) => {
                                set({ limit, offset: 0 })
                            }}
                        />
                    }
                />
            </Panel>

            {previewPeriod === null ? null : (
                <Panel
                    title="Invoice preview"
                    description={`What a draft for ${previewPeriod.periodStart} → ${previewPeriod.periodEnd} would bill. Nothing has been written.`}
                    actions={
                        <Button
                            size="sm"
                            variant="quiet"
                            onClick={() => {
                                setPreviewPeriod(null)
                            }}
                        >
                            Clear preview
                        </Button>
                    }
                >
                    {preview.isError && preview.data === undefined ? (
                        <div className="p-4">
                            <ReadError
                                what="the invoice preview"
                                onRetry={() => void preview.refetch()}
                            />
                        </div>
                    ) : preview.data === undefined ? (
                        <p className="text-muted-foreground p-4 text-sm">
                            Valuing the period…
                        </p>
                    ) : (
                        <PreviewBody
                            preview={preview.data}
                            creating={createDraft.pending}
                            onCreate={() => {
                                createDraft.mutate(
                                    {
                                        periodStart: previewPeriod.periodStart,
                                        periodEnd: previewPeriod.periodEnd,
                                    },
                                    {
                                        onSuccess: (created) => {
                                            setSelected(created.id)
                                            setPreviewPeriod(null)
                                        },
                                    }
                                )
                            }}
                        />
                    )}
                </Panel>
            )}

            {selected === null ? null : (
                <InvoiceSheet
                    invoice={detail.data}
                    loading={detail.isPending}
                    failed={detail.isError && detail.data === undefined}
                    pending={detailPending}
                    exporting={exportInvoice.pending}
                    downloadingPdf={downloadPdf.pending}
                    pdfRefusal={
                        detail.data !== undefined &&
                        pdfRefusalId === detail.data.id
                            ? pdfRefusal
                            : null
                    }
                    onRetryRead={() => void detail.refetch()}
                    onClose={() => {
                        setSelected(null)
                    }}
                    onIssue={() => {
                        if (detail.data !== undefined) {
                            issue.mutate(detail.data.id)
                        }
                    }}
                    onMarkPaid={() => {
                        if (detail.data !== undefined) {
                            markPaid.mutate({ id: detail.data.id })
                        }
                    }}
                    onRetryPayment={() => {
                        if (detail.data !== undefined) {
                            retry.mutate(detail.data.id)
                        }
                    }}
                    onVoid={() => {
                        setReason('')
                        setVoidTarget(detail.data ?? null)
                    }}
                    onMarkUncollectible={() => {
                        setReason('')
                        setUncollectibleTarget(detail.data ?? null)
                    }}
                    onExport={() => {
                        if (detail.data !== undefined) {
                            exportInvoice.mutate(detail.data.id)
                        }
                    }}
                    onDownloadPdf={() => {
                        if (detail.data !== undefined) {
                            downloadInvoicePdf(detail.data.id)
                        }
                    }}
                />
            )}

            {previewOpen ? (
                <PreviewPeriodSheet
                    onPreview={(period) => {
                        setPreviewPeriod(period)
                    }}
                    onClose={() => {
                        setPreviewOpen(false)
                    }}
                />
            ) : null}

            <ConfirmDialog
                open={voidTarget !== null}
                onOpenChange={(open) => {
                    if (!open) setVoidTarget(null)
                }}
                title={`Void invoice ${voidTarget?.number ?? ''}?`}
                consequence="The invoice stops being collectible and stays in the ledger as void. This is recorded in its status history."
                confirmLabel="Void invoice"
                pending={voidInvoice.pending}
                onConfirm={() => {
                    if (voidTarget !== null) {
                        voidInvoice.mutate({
                            id: voidTarget.id,
                            reason:
                                reason.trim() === ''
                                    ? 'Voided in the console'
                                    : reason.trim(),
                        })
                    }
                }}
            >
                <Field label="Reason" hint="Recorded in the status history.">
                    <TextInput
                        value={reason}
                        onChange={(event) => {
                            setReason(event.target.value)
                        }}
                        placeholder="Duplicate period"
                    />
                </Field>
            </ConfirmDialog>

            <ConfirmDialog
                open={uncollectibleTarget !== null}
                onOpenChange={(open) => {
                    if (!open) setUncollectibleTarget(null)
                }}
                title={`Mark invoice ${uncollectibleTarget?.number ?? ''} uncollectible?`}
                consequence="The invoice is written off. Its lines and history stay in the ledger; it is no longer treated as receivable."
                confirmLabel="Mark uncollectible"
                pending={markUncollectible.pending}
                onConfirm={() => {
                    if (uncollectibleTarget !== null) {
                        markUncollectible.mutate({
                            id: uncollectibleTarget.id,
                            reason:
                                reason.trim() === ''
                                    ? 'No payment received'
                                    : reason.trim(),
                        })
                    }
                }}
            >
                <Field label="Reason" hint="Recorded in the status history.">
                    <TextInput
                        value={reason}
                        onChange={(event) => {
                            setReason(event.target.value)
                        }}
                        placeholder="No payment received"
                    />
                </Field>
            </ConfirmDialog>
        </PageFrame>
    )
}

/** Totals, the per-line breakdown, and the one button that turns a preview into a draft. */
function PreviewBody({
    preview,
    creating,
    onCreate,
}: {
    preview: BillingInvoicePreview
    creating: boolean
    onCreate: () => void
}) {
    return (
        <div className="space-y-4">
            {preview.notChecked.length > 0 ? (
                <div className="px-4 pt-4">
                    <NotChecked sources={preview.notChecked}>
                        The figures those sources would have contributed stay
                        out of the preview; they are not zero.
                    </NotChecked>
                </div>
            ) : null}

            <div className="border-border flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
                <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
                    <span className="flex items-baseline gap-1.5">
                        <span className="text-muted-foreground">Subtotal</span>
                        <span className="font-medium">
                            {money(preview.subtotalMinor, preview.currency)}
                        </span>
                    </span>
                    <span className="flex items-baseline gap-1.5">
                        <span className="text-muted-foreground">Tax</span>
                        <span className="font-medium">
                            {money(preview.taxMinor, preview.currency)}
                        </span>
                    </span>
                    <span className="flex items-baseline gap-1.5">
                        <span className="text-muted-foreground">Total</span>
                        <span className="font-display text-lg font-semibold">
                            {money(preview.totalMinor, preview.currency)}
                        </span>
                    </span>
                </div>
                <div className="flex items-center gap-3">
                    <StatusMark
                        tone={preview.complete ? 'live' : 'idle'}
                        word={preview.complete ? 'Complete' : 'Incomplete'}
                    />
                    <Button
                        variant="primary"
                        loading={creating}
                        onClick={onCreate}
                    >
                        Create draft
                    </Button>
                </div>
            </div>

            <DataTable
                caption="Previewed invoice lines"
                rows={preview.lines}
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
                        cell: (line) => INVOICE_LINE_KIND_LABELS[line.kind],
                    },
                    {
                        id: 'quantity',
                        header: 'Quantity',
                        align: 'end',
                        cell: (line) => (
                            <span>
                                <Num value={line.quantity} />
                                {line.unit === null ? '' : ` ${line.unit}`}
                            </span>
                        ),
                    },
                    {
                        id: 'amount',
                        header: 'Amount',
                        align: 'end',
                        cell: (line) => (
                            <span className="font-medium">
                                {money(line.amountMinor, line.currency)}
                            </span>
                        ),
                    },
                ]}
                empty={
                    <EmptyState
                        title="Nothing to bill"
                        hint="No stored rollup in this period carried a rated quantity."
                    />
                }
            />
        </div>
    )
}
