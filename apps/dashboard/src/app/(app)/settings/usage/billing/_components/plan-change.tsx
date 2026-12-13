'use client'

import { Minus, Plus } from 'lucide-react'
import { useState } from 'react'

import type {
    BillingPlan,
    BillingPlanChange,
} from '@deployer/bff-contracts/modules/billing'
import {
    Button,
    DataTable,
    EmptyState,
    Field,
    InlineAlert,
    KeyValueList,
    Panel,
    ReadError,
    Select,
    TextInput,
    Time,
    formatBytes,
} from '@deployer/ui/dashboard'

import {
    useApplyPlanChange,
    usePlanChangeHistory,
    usePreviewPlanChange,
} from '@/domains/usage/billing/hooks'
import {
    PLAN_CHANGE_PREVIEW_LINE_LABELS,
    planChangeExceedsKindLabel,
    planPriceLabel,
} from '@/domains/usage/billing/labels'
import {
    formatMinor,
    planChangeExceedsFromUnknown,
    planChangeRefusalCodeFromUnknown,
} from '@/domains/usage/billing/model'

function planNameOf(
    plans: readonly BillingPlan[],
    planId: string | null
): string | null {
    if (planId === null) return null
    return plans.find((plan) => plan.id === planId)?.name ?? planId
}

/** A refusal figure: storage entitlements are bytes, seats/services are counts. */
function refusalFigure(kind: string, value: number | null): string {
    if (value === null) return '—'
    if (kind === 'storage') return formatBytes(value) ?? String(value)
    return String(value)
}

function ExceedsList({
    entries,
}: {
    entries: readonly {
        kind: string
        current: number | null
        limit: number | null
    }[]
}) {
    return (
        <ul className="list-inside list-disc space-y-1">
            {entries.map((entry, index) => (
                <li key={`${entry.kind}-${String(index)}`}>
                    {planChangeExceedsKindLabel(entry.kind)}: current{' '}
                    {refusalFigure(entry.kind, entry.current)} exceeds the
                    target limit {refusalFigure(entry.kind, entry.limit)}
                </li>
            ))}
        </ul>
    )
}

/**
 * The plan picker, the seat stepper and the prorated preview that must be
 * calculated — and read by the operator — before a change can be confirmed.
 * Changing the plan or the seats after a preview marks that preview stale:
 * the confirm button refuses until the new combination has been previewed.
 * A preview carrying a typed refusal (`below_current_usage` /
 * `usage_not_checked`) disables the confirm and names exactly what exceeds
 * the target; nothing here decides eligibility itself.
 */
export function PlanChangeControls({
    plans,
    currency,
    currentSeats,
    selectedPlan,
    onPlanChange,
}: {
    plans: readonly BillingPlan[]
    currency: string
    currentSeats: number | null
    selectedPlan: string
    onPlanChange: (planId: string) => void
}) {
    const [seatsText, setSeatsText] = useState('')
    const [seatsEdited, setSeatsEdited] = useState(false)
    const [previewForKey, setPreviewForKey] = useState<string | null>(null)
    const [applied, setApplied] = useState<{
        key: string
        record: BillingPlanChange
    } | null>(null)

    const typedSeats = Number.parseInt(seatsText.trim(), 10)
    const typedSeatsValid =
        /^\d+$/.test(seatsText.trim()) &&
        Number.isInteger(typedSeats) &&
        typedSeats >= 1
    const effectiveSeats = seatsEdited
        ? typedSeatsValid
            ? typedSeats
            : Number.NaN
        : (currentSeats ?? 1)
    const seatsValid = Number.isInteger(effectiveSeats) && effectiveSeats >= 1
    const inputKey = `${selectedPlan}:${String(effectiveSeats)}`

    const preview = usePreviewPlanChange()
    const apply = useApplyPlanChange((record) => {
        setApplied({ key: inputKey, record })
    })

    const previewData = preview.data
    const previewFresh =
        previewData !== undefined &&
        previewForKey !== null &&
        previewForKey === inputKey
    const previewRefused =
        previewData !== undefined && previewData.refusal !== null
    const alreadyApplied = applied !== null && applied.key === inputKey
    const applyExceeds =
        apply.isError && apply.error !== undefined
            ? planChangeExceedsFromUnknown(apply.error)
            : []
    const applyRefusalCode =
        apply.isError && apply.error !== undefined
            ? planChangeRefusalCodeFromUnknown(apply.error)
            : null

    const setSeats = (value: string): void => {
        setSeatsText(value)
        setSeatsEdited(true)
    }
    const step = (delta: number): void => {
        const base = Number.isInteger(effectiveSeats) ? effectiveSeats : 1
        setSeats(String(Math.max(1, base + delta)))
    }

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-end gap-3">
                <div className="min-w-56 flex-1">
                    <Select
                        aria-label="Plan"
                        value={selectedPlan}
                        onValueChange={onPlanChange}
                        options={plans.map((plan) => {
                            const price = plan.prices.find(
                                (entry) => entry.currency === currency
                            )
                            return {
                                value: plan.id,
                                label:
                                    price === undefined
                                        ? plan.name
                                        : `${plan.name} · ${planPriceLabel(price)}`,
                            }
                        })}
                    />
                </div>
                <div className="w-44">
                    <Field
                        label="Seats"
                        hint="Billed seats from the effective date."
                        error={
                            seatsEdited && !seatsValid
                                ? 'Enter a whole number of at least 1'
                                : undefined
                        }
                    >
                        <div className="flex items-center gap-1">
                            <Button
                                size="sm"
                                variant="secondary"
                                aria-label="One fewer seat"
                                iconStart={<Minus aria-hidden />}
                                disabled={!seatsValid || effectiveSeats <= 1}
                                onClick={() => {
                                    step(-1)
                                }}
                            />
                            <TextInput
                                aria-label="Seats"
                                inputMode="numeric"
                                value={
                                    seatsEdited
                                        ? seatsText
                                        : String(currentSeats ?? 1)
                                }
                                onChange={(event) => {
                                    setSeats(event.target.value)
                                }}
                            />
                            <Button
                                size="sm"
                                variant="secondary"
                                aria-label="One more seat"
                                iconStart={<Plus aria-hidden />}
                                onClick={() => {
                                    step(1)
                                }}
                            />
                        </div>
                    </Field>
                </div>
                <Button
                    variant="secondary"
                    loading={preview.pending}
                    disabled={selectedPlan === '' || !seatsValid}
                    onClick={() => {
                        setPreviewForKey(inputKey)
                        preview.mutate({
                            targetPlanId: selectedPlan,
                            seats: effectiveSeats,
                        })
                    }}
                >
                    Preview change
                </Button>
                <Button
                    variant="primary"
                    loading={apply.pending}
                    disabled={
                        !previewFresh ||
                        previewRefused ||
                        alreadyApplied ||
                        !seatsValid
                    }
                    onClick={() => {
                        apply.mutate({
                            targetPlanId: selectedPlan,
                            seats: effectiveSeats,
                        })
                    }}
                >
                    Confirm plan change
                </Button>
            </div>

            {currentSeats === null ? null : (
                <p className="text-muted-foreground text-sm">
                    Currently {String(currentSeats)} seat
                    {currentSeats === 1 ? '' : 's'} on this subscription.
                </p>
            )}

            {previewData !== undefined && !previewFresh ? (
                <InlineAlert tone="warn" title="Preview is out of date">
                    The plan or seat count changed after this preview was
                    calculated. Preview the change again before confirming — the
                    figures below belong to the earlier combination.
                </InlineAlert>
            ) : null}

            {previewData?.refusal?.code === 'below_current_usage' ? (
                <InlineAlert
                    tone="danger"
                    title="Target plan cannot take this usage"
                >
                    <ExceedsList entries={previewData.refusal.exceeding} />
                </InlineAlert>
            ) : null}

            {previewData?.refusal?.code === 'usage_not_checked' ? (
                <InlineAlert
                    tone="warn"
                    title="Current usage could not be checked"
                >
                    The usage reads failed, so no downgrade decision could be
                    made honestly. Nothing was confirmed; preview again once
                    usage can be read.
                </InlineAlert>
            ) : null}

            {applyExceeds.length > 0 ? (
                <InlineAlert
                    tone="danger"
                    title="Target plan cannot take this usage"
                >
                    <ExceedsList entries={applyExceeds} />
                </InlineAlert>
            ) : applyRefusalCode === 'usage_not_checked' ? (
                <InlineAlert
                    tone="warn"
                    title="Current usage could not be checked"
                >
                    The usage reads failed, so the change was not applied.
                    Preview again once usage can be read.
                </InlineAlert>
            ) : null}

            {previewData === undefined ? null : (
                <div className="border-border space-y-4 border-t pt-4">
                    <KeyValueList
                        items={[
                            {
                                label: 'Target plan',
                                value:
                                    previewData.targetPlan.name ??
                                    planNameOf(plans, previewData.targetPlanId),
                            },
                            {
                                label: 'Current plan',
                                value: previewData.currentPlan?.name ?? null,
                                hidden: previewData.currentPlan === null,
                            },
                            {
                                label: 'Seats',
                                value: `${String(previewData.currentSeats)} → ${String(previewData.targetSeats)}`,
                            },
                            {
                                label: 'Seat change',
                                value:
                                    previewData.seatDelta > 0
                                        ? `+${String(previewData.seatDelta)}`
                                        : String(previewData.seatDelta),
                            },
                            {
                                label: 'Prorated charge',
                                value:
                                    formatMinor(
                                        previewData.proratedChargeMinor,
                                        previewData.currency
                                    ) ?? 'Not priced',
                            },
                            {
                                label: 'Period remaining',
                                value: `${String(Number((previewData.remainingFractionBps / 100).toFixed(2)))}% of ${previewData.periodStart.slice(0, 10)} → ${previewData.periodEnd.slice(0, 10)}`,
                            },
                            {
                                label: 'Effective',
                                value: <Time value={previewData.effectiveAt} />,
                            },
                        ]}
                    />
                    {previewData.lines.length === 0 ? null : (
                        <DataTable
                            caption="Proration lines"
                            rows={previewData.lines.map((line, index) => ({
                                ...line,
                                rowKey: `${line.kind}-${String(index)}`,
                            }))}
                            getRowId={(line) => line.rowKey}
                            maxHeight="none"
                            columns={[
                                {
                                    id: 'description',
                                    header: 'Line',
                                    primary: true,
                                    cell: (line) => (
                                        <span className="flex flex-col gap-0.5">
                                            <span>{line.description}</span>
                                            <span className="text-muted-foreground text-xs">
                                                {
                                                    PLAN_CHANGE_PREVIEW_LINE_LABELS[
                                                        line.kind
                                                    ]
                                                }
                                            </span>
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
                                            ) ?? 'Not priced'}
                                        </span>
                                    ),
                                },
                            ]}
                        />
                    )}
                </div>
            )}

            {alreadyApplied && applied !== null ? (
                <InlineAlert title="Plan change applied">
                    Applied to{' '}
                    {planNameOf(plans, applied.record.toPlanId) ??
                        applied.record.toPlanId}{' '}
                    with {String(applied.record.toSeats)} seats, effective{' '}
                    <Time value={applied.record.effectiveAt} />. Prorated charge{' '}
                    {formatMinor(
                        applied.record.proratedChargeMinor,
                        applied.record.currency
                    ) ?? 'Not priced'}
                    .
                    {applied.record.provider === 'manual'
                        ? ' Manual billing: no payment was taken in the console.'
                        : ''}
                </InlineAlert>
            ) : null}
        </div>
    )
}

/** The recorded plan/seat changes, newest first as the backend returns them. */
export function PlanChangeHistory({
    plans,
}: {
    plans: readonly BillingPlan[]
}) {
    const history = usePlanChangeHistory()
    const rows = history.data?.changes ?? []

    return (
        <Panel
            title="Plan-change history"
            description="Every applied plan or seat change, with the prorated charge that was calculated for it."
        >
            {history.isError && history.data === undefined ? (
                <div className="p-4">
                    <ReadError
                        what="the plan-change history"
                        onRetry={() => void history.refetch()}
                    />
                </div>
            ) : history.data === undefined ? (
                <p className="text-muted-foreground p-4 text-sm">
                    Reading the plan-change history…
                </p>
            ) : rows.length === 0 ? (
                <EmptyState
                    title="No plan change recorded yet"
                    hint="A change applied above is recorded here with its prorated charge and effective date."
                />
            ) : (
                <DataTable
                    caption="Plan-change history"
                    rows={rows}
                    getRowId={(record) => record.id}
                    columns={[
                        {
                            id: 'when',
                            header: 'Recorded',
                            primary: true,
                            cell: (record) => <Time value={record.createdAt} />,
                        },
                        {
                            id: 'change',
                            header: 'Change',
                            cell: (record) => (
                                <span>
                                    {record.fromPlanId === null
                                        ? (planNameOf(plans, record.toPlanId) ??
                                          record.toPlanId)
                                        : `${planNameOf(plans, record.fromPlanId) ?? record.fromPlanId} → ${planNameOf(plans, record.toPlanId) ?? record.toPlanId}`}
                                </span>
                            ),
                        },
                        {
                            id: 'seats',
                            header: 'Seats',
                            align: 'end',
                            cell: (record) =>
                                record.fromSeats === record.toSeats
                                    ? String(record.toSeats)
                                    : `${String(record.fromSeats)} → ${String(record.toSeats)}`,
                        },
                        {
                            id: 'prorated',
                            header: 'Prorated charge',
                            align: 'end',
                            cell: (record) => (
                                <span className="font-medium">
                                    {formatMinor(
                                        record.proratedChargeMinor,
                                        record.currency
                                    ) ?? 'Not priced'}
                                </span>
                            ),
                        },
                        {
                            id: 'effective',
                            header: 'Effective',
                            align: 'end',
                            hideBelow: 'sm',
                            cell: (record) => (
                                <Time value={record.effectiveAt} />
                            ),
                        },
                    ]}
                />
            )}
        </Panel>
    )
}
