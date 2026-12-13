'use client'

import { Download, Plus } from 'lucide-react'
import { useState, type ReactNode } from 'react'

import type {
    BillingBudget,
    BillingBudgetState,
    BillingCostCentre,
} from '@deployer/bff-contracts/modules/billing'
import {
    Button,
    Bytes,
    ConfirmDialog,
    DataTable,
    EmptyState,
    InlineAlert,
    NotChecked,
    Num,
    PageFrame,
    PageHeader,
    Panel,
    ProgressBar,
    ReadError,
    SegmentedControl,
    Select,
    StatusMark,
    Time,
    listSources,
    type Tone,
} from '@deployer/ui/dashboard'

import { useActiveOrganization } from '@/domains/organizations/hooks'
import {
    useActivatePriceSheet,
    useArchivePriceSheet,
    useBillingMeta,
    useBudgetAlerts,
    useBudgetStatus,
    useCostCentres,
    useEvaluateBudgets,
    useExportShowback,
    usePriceSheets,
    useProjectChoices,
    useRemoveBudget,
    useRemoveCostCentre,
    useShowback,
    useUnassignCostCentre,
} from '@/domains/usage/billing/hooks'
import {
    BILLING_RANGES,
    BUDGET_PERIOD_LABELS,
    BUDGET_SCOPE_LABELS,
    BUDGET_STATE_LABELS,
    METRIC_LABELS,
    PRICE_SHEET_STATUS_LABELS,
    SHOWBACK_GROUPS,
    rangeLabel,
} from '@/domains/usage/billing/labels'
import { formatMinor, showbackRowLabel } from '@/domains/usage/billing/model'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'

import { TenantLine } from '../_components/tenant-line'

import { BudgetSheet } from './_components/budget-sheet'
import {
    CostCentreAssignmentSheet,
    CostCentreSheet,
} from './_components/cost-centre-sheet'
import { PriceSheetSheet } from './_components/price-sheet-sheet'

const LIST = {
    range: param.oneOf(
        BILLING_RANGES.map((entry) => entry.value),
        '30d'
    ),
    groupBy: param.oneOf(
        SHOWBACK_GROUPS.map((entry) => entry.value),
        'project'
    ),
}

function budgetTone(state: BillingBudgetState): Tone {
    if (state === 'under') return 'live'
    if (state === 'exceeded') return 'fault'
    return 'idle'
}

function money(amountMinor: number | null, currency: string): ReactNode {
    const formatted = formatMinor(amountMinor, currency)
    return (
        formatted ?? <span className="text-muted-foreground">Not priced</span>
    )
}

/**
 * Cost, budgets and price sheets over the stored metering rollups.
 *
 * Every figure here is rated, not measured: the quantities come from metering
 * and the money from the active price sheet. When either leg is missing the
 * cost is "Not priced" and the state is "Not checked", never zero.
 */
export default function BillingCostPage() {
    const scope = useActiveOrganization()
    const { state, set } = useUrlState(LIST)

    const meta = useBillingMeta()
    const showback = useShowback(state.range, state.groupBy)
    const statuses = useBudgetStatus(state.range)
    const alerts = useBudgetAlerts(state.range)
    const sheets = usePriceSheets()
    const centres = useCostCentres()
    const projects = useProjectChoices()
    const evaluate = useEvaluateBudgets()
    const exportShowback = useExportShowback()
    const activateSheet = useActivatePriceSheet()
    const archiveSheet = useArchivePriceSheet()
    const removeBudget = useRemoveBudget()
    const removeCostCentre = useRemoveCostCentre()
    const unassign = useUnassignCostCentre()

    const [budgetDraft, setBudgetDraft] = useState<{
        budget: BillingBudget | null
    } | null>(null)
    const [removingBudget, setRemovingBudget] = useState<BillingBudget | null>(
        null
    )
    const [priceSheetOpen, setPriceSheetOpen] = useState(false)
    const [costCentreDraft, setCostCentreDraft] = useState<{
        centre: BillingCostCentre | null
    } | null>(null)
    const [assignTo, setAssignTo] = useState<BillingCostCentre | null>(null)
    const [removingCentre, setRemovingCentre] =
        useState<BillingCostCentre | null>(null)

    const report = showback.data
    const currencies =
        meta.data === undefined || meta.data.currencies.length === 0
            ? ['usd']
            : meta.data.currencies
    const currency = report?.currency ?? meta.data?.currency ?? 'usd'
    const sheetsList = sheets.data?.priceSheets ?? []
    const activeSheet = sheetsList.find((sheet) => sheet.status === 'active')
    const budgetStatuses = statuses.data?.statuses ?? []
    const budgetAlerts = alerts.data?.alerts ?? []
    const budgetName = (id: string) =>
        budgetStatuses.find((status) => status.budget.id === id)?.budget.name ??
        id

    return (
        <PageFrame>
            <PageHeader
                title="Cost and budgets"
                description="What the stored metering rollups consumed, valued by the active price sheet, and the budgets that watch it."
                meta={<TenantLine name={scope.active?.name ?? null} />}
            />

            <Panel
                title="Showback"
                description={`Rated cost for the last ${rangeLabel(state.range)}, grouped by ${state.groupBy === 'cost_centre' ? 'cost centre' : state.groupBy}.`}
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <SegmentedControl
                            aria-label="Period"
                            size="sm"
                            value={state.range}
                            onValueChange={(value) => {
                                set({ range: value as typeof state.range })
                            }}
                            options={BILLING_RANGES.map((entry) => ({
                                value: entry.value,
                                label: entry.label,
                            }))}
                        />
                        <Select
                            aria-label="Group by"
                            value={state.groupBy}
                            onValueChange={(value) => {
                                set({ groupBy: value as typeof state.groupBy })
                            }}
                            options={SHOWBACK_GROUPS.map((entry) => ({
                                value: entry.value,
                                label: entry.label,
                            }))}
                        />
                    </div>
                }
            >
                {showback.isError && report === undefined ? (
                    <div className="p-4">
                        <ReadError
                            what="the showback report"
                            onRetry={() => void showback.refetch()}
                        />
                    </div>
                ) : report === undefined ? (
                    <p className="text-muted-foreground p-4 text-sm">
                        Reading the showback report…
                    </p>
                ) : (
                    <>
                        {report.notChecked.length > 0 ? (
                            <div className="p-4 pb-0">
                                <NotChecked
                                    sources={report.notChecked}
                                    onRetry={() => void showback.refetch()}
                                >
                                    The figures those sources would have
                                    contributed stay null; their cost is not
                                    zero.
                                </NotChecked>
                            </div>
                        ) : null}
                        {report.denied.length > 0 ? (
                            <div className="p-4 pb-0">
                                <InlineAlert tone="warn" title="Not readable">
                                    This caller may not read{' '}
                                    {listSources(report.denied)}. Their figures
                                    stay out of the report; ask an administrator
                                    for access.
                                </InlineAlert>
                            </div>
                        ) : null}

                        <div className="border-border flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
                            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
                                {(
                                    [
                                        ['CPU', report.totals.cpuCostMinor],
                                        [
                                            'Memory',
                                            report.totals.memoryCostMinor,
                                        ],
                                        [
                                            'Egress',
                                            report.totals.egressCostMinor,
                                        ],
                                        [
                                            'Storage',
                                            report.totals.storageCostMinor,
                                        ],
                                    ] as const
                                ).map(([label, value]) => (
                                    <span
                                        key={label}
                                        className="flex items-baseline gap-1.5"
                                    >
                                        <span className="text-muted-foreground">
                                            {label}
                                        </span>
                                        <span className="font-medium">
                                            {money(value, currency)}
                                        </span>
                                    </span>
                                ))}
                                <span className="flex items-baseline gap-1.5">
                                    <span className="text-muted-foreground">
                                        Total
                                    </span>
                                    <span className="font-display text-lg font-semibold">
                                        {money(
                                            report.totals.totalCostMinor,
                                            currency
                                        )}
                                    </span>
                                </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-3">
                                <StatusMark
                                    tone={report.complete ? 'live' : 'idle'}
                                    word={
                                        report.complete
                                            ? 'Complete'
                                            : 'Incomplete'
                                    }
                                />
                                <Button
                                    size="sm"
                                    variant="secondary"
                                    iconStart={<Download aria-hidden />}
                                    loading={exportShowback.pending}
                                    onClick={() => {
                                        exportShowback.mutate({
                                            range: state.range,
                                            groupBy: state.groupBy,
                                        })
                                    }}
                                >
                                    Export CSV
                                </Button>
                            </div>
                        </div>

                        <p className="text-muted-foreground px-4 py-2 text-sm">
                            {report.priceSheet === null
                                ? 'No price sheet valued this period: every cost below is “Not priced”.'
                                : `Valued by ${report.priceSheet.name} (v${String(report.priceSheet.version)}).`}
                        </p>

                        <DataTable
                            caption={`Showback by ${state.groupBy}`}
                            rows={report.lines}
                            getRowId={(line) => line.key}
                            columns={[
                                {
                                    id: 'label',
                                    header: 'Group',
                                    primary: true,
                                    cell: (line) => (
                                        <span className="flex flex-col gap-0.5">
                                            <span className="font-medium">
                                                {showbackRowLabel(line)}
                                            </span>
                                            {line.costCentreCode ===
                                            null ? null : (
                                                <span className="text-muted-foreground text-xs">
                                                    {line.costCentreCode}
                                                </span>
                                            )}
                                        </span>
                                    ),
                                },
                                {
                                    id: 'cpu',
                                    header: 'CPU',
                                    align: 'end',
                                    cell: (line) => (
                                        <span className="flex flex-col items-end gap-0.5">
                                            <span>
                                                <Num
                                                    value={line.cpuCoreSeconds}
                                                />{' '}
                                                <span className="text-muted-foreground text-xs">
                                                    core-s
                                                </span>
                                            </span>
                                            <span className="text-muted-foreground text-xs">
                                                {money(
                                                    line.cpuCostMinor,
                                                    currency
                                                )}
                                            </span>
                                        </span>
                                    ),
                                },
                                {
                                    id: 'memory',
                                    header: 'Memory',
                                    align: 'end',
                                    hideBelow: 'sm',
                                    cell: (line) => (
                                        <span className="flex flex-col items-end gap-0.5">
                                            <span>
                                                <Num
                                                    value={
                                                        line.memoryByteSeconds
                                                    }
                                                />{' '}
                                                <span className="text-muted-foreground text-xs">
                                                    byte-s
                                                </span>
                                            </span>
                                            <span className="text-muted-foreground text-xs">
                                                {money(
                                                    line.memoryCostMinor,
                                                    currency
                                                )}
                                            </span>
                                        </span>
                                    ),
                                },
                                {
                                    id: 'egress',
                                    header: 'Egress',
                                    align: 'end',
                                    hideBelow: 'md',
                                    cell: (line) => (
                                        <span className="flex flex-col items-end gap-0.5">
                                            <span>
                                                <Bytes
                                                    value={line.egressBytes}
                                                />
                                            </span>
                                            <span className="text-muted-foreground text-xs">
                                                {money(
                                                    line.egressCostMinor,
                                                    currency
                                                )}
                                            </span>
                                        </span>
                                    ),
                                },
                                {
                                    id: 'storage',
                                    header: 'Storage',
                                    align: 'end',
                                    hideBelow: 'md',
                                    cell: (line) =>
                                        line.storageByteSeconds === null ? (
                                            <span className="text-muted-foreground">
                                                Not rated
                                            </span>
                                        ) : (
                                            <span className="flex flex-col items-end gap-0.5">
                                                <span>
                                                    <Num
                                                        value={
                                                            line.storageByteSeconds
                                                        }
                                                    />{' '}
                                                    <span className="text-muted-foreground text-xs">
                                                        byte-s
                                                    </span>
                                                </span>
                                                <span className="text-muted-foreground text-xs">
                                                    {money(
                                                        line.storageCostMinor,
                                                        currency
                                                    )}
                                                </span>
                                            </span>
                                        ),
                                },
                                {
                                    id: 'total',
                                    header: 'Total',
                                    align: 'end',
                                    cell: (line) => (
                                        <span className="font-medium">
                                            {money(
                                                line.totalCostMinor,
                                                currency
                                            )}
                                        </span>
                                    ),
                                },
                                {
                                    id: 'state',
                                    header: 'State',
                                    hideBelow: 'lg',
                                    cell: (line) =>
                                        line.notChecked ? (
                                            <StatusMark
                                                tone="idle"
                                                word="Not checked"
                                            />
                                        ) : (
                                            <StatusMark
                                                tone="live"
                                                word="Complete"
                                            />
                                        ),
                                },
                            ]}
                            empty={
                                <EmptyState
                                    title="No cost in this window"
                                    hint="Metering writes no rollup when nothing ran, so there is nothing to rate."
                                />
                            }
                        />
                    </>
                )}
            </Panel>

            <Panel
                title="Budgets"
                description="Each budget compares rated cost with an amount over its period. A threshold records an alert; nothing is emailed by the console."
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <Button
                            size="sm"
                            variant="secondary"
                            loading={evaluate.pending}
                            onClick={() => {
                                evaluate.mutate(state.range)
                            }}
                        >
                            Evaluate budgets
                        </Button>
                        <Button
                            size="sm"
                            variant="secondary"
                            iconStart={<Plus aria-hidden />}
                            onClick={() => {
                                setBudgetDraft({ budget: null })
                            }}
                        >
                            Create budget
                        </Button>
                    </div>
                }
            >
                {statuses.isError && statuses.data === undefined ? (
                    <div className="p-4">
                        <ReadError
                            what="the budget status"
                            onRetry={() => void statuses.refetch()}
                        />
                    </div>
                ) : statuses.data === undefined ? (
                    <p className="text-muted-foreground p-4 text-sm">
                        Reading the budgets…
                    </p>
                ) : budgetStatuses.length === 0 ? (
                    <EmptyState
                        title="No budget yet"
                        hint="A budget watches rated cost against an amount and records an alert when a threshold is crossed."
                        action={
                            <Button
                                variant="secondary"
                                onClick={() => {
                                    setBudgetDraft({ budget: null })
                                }}
                            >
                                Create budget
                            </Button>
                        }
                    />
                ) : (
                    <DataTable
                        caption="Budgets"
                        rows={budgetStatuses}
                        getRowId={(status) => status.budget.id}
                        columns={[
                            {
                                id: 'name',
                                header: 'Budget',
                                primary: true,
                                cell: (status) => (
                                    <span className="flex flex-col gap-0.5">
                                        <span className="font-medium">
                                            {status.budget.name}
                                        </span>
                                        <span className="text-muted-foreground text-xs">
                                            {
                                                BUDGET_SCOPE_LABELS[
                                                    status.budget.scope
                                                ]
                                            }
                                            {status.budget.enabled
                                                ? ''
                                                : ' · Disabled'}
                                        </span>
                                    </span>
                                ),
                            },
                            {
                                id: 'amount',
                                header: 'Amount',
                                align: 'end',
                                cell: (status) => (
                                    <span className="flex flex-col items-end gap-0.5">
                                        <span className="font-medium">
                                            {money(
                                                status.budget.amountMinor,
                                                status.budget.currency
                                            )}
                                        </span>
                                        <span className="text-muted-foreground text-xs">
                                            {
                                                BUDGET_PERIOD_LABELS[
                                                    status.budget.period
                                                ]
                                            }
                                        </span>
                                    </span>
                                ),
                            },
                            {
                                id: 'observed',
                                header: 'Observed',
                                align: 'end',
                                cell: (status) =>
                                    status.observedAmountMinor === null ? (
                                        <span className="text-muted-foreground">
                                            Not checked
                                        </span>
                                    ) : (
                                        <span className="font-medium">
                                            {money(
                                                status.observedAmountMinor,
                                                status.budget.currency
                                            )}
                                        </span>
                                    ),
                            },
                            {
                                id: 'utilization',
                                header: 'Utilization',
                                align: 'end',
                                hideBelow: 'sm',
                                cell: (status) =>
                                    status.utilizationBps === null ? (
                                        <span className="text-muted-foreground">
                                            Not checked
                                        </span>
                                    ) : (
                                        <ProgressBar
                                            className="min-w-28 justify-end"
                                            value={status.utilizationBps / 100}
                                            label={`Utilization of ${status.budget.name}`}
                                            tone={budgetTone(status.state)}
                                            showValue
                                        />
                                    ),
                            },
                            {
                                id: 'state',
                                header: 'State',
                                cell: (status) => (
                                    <StatusMark
                                        tone={budgetTone(status.state)}
                                        word={BUDGET_STATE_LABELS[status.state]}
                                    />
                                ),
                            },
                        ]}
                        rowActions={(status) => [
                            {
                                label: 'Edit budget',
                                onSelect: () => {
                                    setBudgetDraft({ budget: status.budget })
                                },
                            },
                            {
                                label: 'Remove budget',
                                tone: 'danger',
                                separatorBefore: true,
                                onSelect: () => {
                                    setRemovingBudget(status.budget)
                                },
                            },
                        ]}
                        rowActionsLabel={(status) =>
                            `Actions for the ${status.budget.name} budget`
                        }
                        empty={
                            <EmptyState
                                title="No budget yet"
                                hint="Create one to watch rated cost."
                            />
                        }
                    />
                )}

                <div className="border-border border-t p-4">
                    <h3 className="font-display mb-2 text-lg font-semibold">
                        Recorded alerts
                    </h3>
                    {alerts.isError && alerts.data === undefined ? (
                        <ReadError
                            what="the recorded alerts"
                            onRetry={() => void alerts.refetch()}
                        />
                    ) : budgetAlerts.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            No threshold was crossed in this window.
                        </p>
                    ) : (
                        <ul className="divide-border divide-y">
                            {budgetAlerts.map((alert) => (
                                <li
                                    key={alert.id}
                                    className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-2 first:pt-0 last:pb-0"
                                >
                                    <span className="font-medium">
                                        {budgetName(alert.budgetId)}
                                    </span>
                                    <span className="text-sm">
                                        {alert.thresholdPercent}% of{' '}
                                        {money(
                                            alert.observedAmountMinor,
                                            alert.currency
                                        )}{' '}
                                        observed
                                    </span>
                                    <span className="text-muted-foreground text-xs">
                                        {alert.status === 'acknowledged'
                                            ? 'Acknowledged'
                                            : 'Recorded'}{' '}
                                        <Time value={alert.createdAt} />
                                    </span>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            </Panel>

            <Panel
                title="Price sheet"
                description="The rate card that values showback. Rates are per unit; a sheet is never edited in place."
                actions={
                    <Button
                        size="sm"
                        variant="secondary"
                        iconStart={<Plus aria-hidden />}
                        onClick={() => {
                            setPriceSheetOpen(true)
                        }}
                    >
                        Create draft
                    </Button>
                }
            >
                {sheets.isError && sheets.data === undefined ? (
                    <div className="p-4">
                        <ReadError
                            what="the price sheets"
                            onRetry={() => void sheets.refetch()}
                        />
                    </div>
                ) : sheets.data === undefined ? (
                    <p className="text-muted-foreground p-4 text-sm">
                        Reading the price sheets…
                    </p>
                ) : (
                    <div className="space-y-4">
                        {activeSheet === undefined ? (
                            <div className="p-4 pb-0">
                                <InlineAlert
                                    tone="warn"
                                    title="No active sheet"
                                >
                                    No price sheet is active. Showback costs are
                                    null (“Not priced”) until one is activated.
                                </InlineAlert>
                            </div>
                        ) : (
                            <div className="border-border border-b">
                                <div className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-3">
                                    <p className="font-medium">
                                        {activeSheet.name} · v
                                        {activeSheet.version} ·{' '}
                                        {activeSheet.currency.toUpperCase()}
                                    </p>
                                    <p className="text-muted-foreground text-xs">
                                        Effective{' '}
                                        <Time
                                            value={activeSheet.effectiveFrom}
                                        />
                                    </p>
                                </div>
                                <DataTable
                                    caption={`Rates in ${activeSheet.name}`}
                                    rows={activeSheet.rates}
                                    getRowId={(rate) => rate.metric}
                                    columns={[
                                        {
                                            id: 'metric',
                                            header: 'Metric',
                                            primary: true,
                                            cell: (rate) =>
                                                METRIC_LABELS[rate.metric],
                                        },
                                        {
                                            id: 'unit',
                                            header: 'Unit',
                                            cell: (rate) => rate.unit,
                                        },
                                        {
                                            id: 'unitSize',
                                            header: 'Base units',
                                            align: 'end',
                                            cell: (rate) => (
                                                <Num value={rate.unitSize} />
                                            ),
                                        },
                                        {
                                            id: 'price',
                                            header: 'Price',
                                            align: 'end',
                                            cell: (rate) => (
                                                <span className="font-medium">
                                                    {money(
                                                        rate.priceMinor,
                                                        activeSheet.currency
                                                    )}{' '}
                                                    <span className="text-muted-foreground text-xs">
                                                        per {rate.unit}
                                                    </span>
                                                </span>
                                            ),
                                        },
                                    ]}
                                />
                                <p className="text-muted-foreground px-4 py-3 text-sm">
                                    Storage is not rated from metering: the
                                    collector stores a maximum byte count, not
                                    byte-seconds, so a storage rate has no
                                    measured quantity to multiply.
                                </p>
                            </div>
                        )}

                        {sheetsList.length === 0 ? (
                            <EmptyState
                                title="No price sheet"
                                hint="Create a draft, check the rates, then activate it."
                                action={
                                    <Button
                                        variant="secondary"
                                        onClick={() => {
                                            setPriceSheetOpen(true)
                                        }}
                                    >
                                        Create draft
                                    </Button>
                                }
                            />
                        ) : (
                            <DataTable
                                caption="Price sheet versions"
                                rows={sheetsList}
                                getRowId={(sheet) => sheet.id}
                                columns={[
                                    {
                                        id: 'name',
                                        header: 'Sheet',
                                        primary: true,
                                        cell: (sheet) =>
                                            `${sheet.name} · v${String(sheet.version)}`,
                                    },
                                    {
                                        id: 'currency',
                                        header: 'Currency',
                                        cell: (sheet) =>
                                            sheet.currency.toUpperCase(),
                                    },
                                    {
                                        id: 'status',
                                        header: 'Status',
                                        cell: (sheet) => (
                                            <StatusMark
                                                tone={
                                                    sheet.status === 'active'
                                                        ? 'live'
                                                        : 'idle'
                                                }
                                                word={
                                                    PRICE_SHEET_STATUS_LABELS[
                                                        sheet.status
                                                    ]
                                                }
                                            />
                                        ),
                                    },
                                    {
                                        id: 'effective',
                                        header: 'Effective from',
                                        align: 'end',
                                        hideBelow: 'md',
                                        cell: (sheet) => (
                                            <Time value={sheet.effectiveFrom} />
                                        ),
                                    },
                                    {
                                        id: 'actions',
                                        header: '',
                                        align: 'end',
                                        cell: (sheet) => (
                                            <span className="flex justify-end gap-2">
                                                {sheet.status === 'active' ? (
                                                    <Button
                                                        size="sm"
                                                        variant="quiet"
                                                        loading={
                                                            archiveSheet.pending
                                                        }
                                                        onClick={() => {
                                                            archiveSheet.mutate(
                                                                sheet.id
                                                            )
                                                        }}
                                                    >
                                                        Archive
                                                    </Button>
                                                ) : sheet.status === 'draft' ? (
                                                    <Button
                                                        size="sm"
                                                        variant="secondary"
                                                        loading={
                                                            activateSheet.pending
                                                        }
                                                        onClick={() => {
                                                            activateSheet.mutate(
                                                                sheet.id
                                                            )
                                                        }}
                                                    >
                                                        Activate
                                                    </Button>
                                                ) : null}
                                            </span>
                                        ),
                                    },
                                ]}
                            />
                        )}
                    </div>
                )}
            </Panel>

            <Panel
                title="Cost centres"
                description="Where cost is attributed. A project (or one environment of it) belongs to one cost centre."
                actions={
                    <Button
                        size="sm"
                        variant="secondary"
                        iconStart={<Plus aria-hidden />}
                        onClick={() => {
                            setCostCentreDraft({ centre: null })
                        }}
                    >
                        Create cost centre
                    </Button>
                }
            >
                {centres.isError && centres.data === undefined ? (
                    <div className="p-4">
                        <ReadError
                            what="the cost centres"
                            onRetry={() => void centres.refetch()}
                        />
                    </div>
                ) : centres.data === undefined ? (
                    <p className="text-muted-foreground p-4 text-sm">
                        Reading the cost centres…
                    </p>
                ) : centres.data.costCentres.length === 0 ? (
                    <EmptyState
                        title="No cost centre yet"
                        hint="Create one, then assign the projects whose cost belongs to it."
                        action={
                            <Button
                                variant="secondary"
                                onClick={() => {
                                    setCostCentreDraft({ centre: null })
                                }}
                            >
                                Create cost centre
                            </Button>
                        }
                    />
                ) : (
                    <DataTable
                        caption="Cost centres"
                        rows={centres.data.costCentres}
                        getRowId={(centre) => centre.id}
                        columns={[
                            {
                                id: 'name',
                                header: 'Cost centre',
                                primary: true,
                                cell: (centre) => (
                                    <span className="flex flex-col gap-0.5">
                                        <span className="font-medium">
                                            {centre.name}
                                        </span>
                                        <span className="text-muted-foreground text-xs">
                                            {centre.code}
                                        </span>
                                    </span>
                                ),
                            },
                            {
                                id: 'assignments',
                                header: 'Assigned projects',
                                cell: (centre) =>
                                    centre.assignments.length === 0 ? (
                                        <span className="text-muted-foreground">
                                            None assigned
                                        </span>
                                    ) : (
                                        <span className="flex flex-col gap-1">
                                            {centre.assignments.map(
                                                (assignment) => (
                                                    <span
                                                        key={assignment.id}
                                                        className="flex flex-wrap items-center gap-2 text-sm"
                                                    >
                                                        <span>
                                                            {projects.options.find(
                                                                (option) =>
                                                                    option.value ===
                                                                    assignment.projectId
                                                            )?.label ??
                                                                assignment.projectId}
                                                            {assignment.environment ===
                                                            '*'
                                                                ? ' · every environment'
                                                                : ` · ${assignment.environment}`}
                                                        </span>
                                                        <Button
                                                            size="sm"
                                                            variant="quiet"
                                                            disabled={
                                                                unassign.pending
                                                            }
                                                            onClick={() => {
                                                                unassign.mutate(
                                                                    assignment.id
                                                                )
                                                            }}
                                                        >
                                                            Unassign
                                                        </Button>
                                                    </span>
                                                )
                                            )}
                                        </span>
                                    ),
                            },
                            {
                                id: 'actions',
                                header: '',
                                align: 'end',
                                cell: (centre) => (
                                    <span className="flex justify-end gap-2">
                                        <Button
                                            size="sm"
                                            variant="secondary"
                                            onClick={() => {
                                                setAssignTo(centre)
                                            }}
                                        >
                                            Assign project
                                        </Button>
                                        <Button
                                            size="sm"
                                            variant="quiet"
                                            onClick={() => {
                                                setCostCentreDraft({
                                                    centre,
                                                })
                                            }}
                                        >
                                            Edit
                                        </Button>
                                    </span>
                                ),
                            },
                        ]}
                        rowActions={(centre) => [
                            {
                                label: 'Assign project',
                                onSelect: () => {
                                    setAssignTo(centre)
                                },
                            },
                            {
                                label: 'Edit cost centre',
                                onSelect: () => {
                                    setCostCentreDraft({ centre })
                                },
                            },
                            {
                                label: 'Remove cost centre',
                                tone: 'danger',
                                separatorBefore: true,
                                onSelect: () => {
                                    setRemovingCentre(centre)
                                },
                            },
                        ]}
                        rowActionsLabel={(centre) =>
                            `Actions for ${centre.name}`
                        }
                        empty={
                            <EmptyState
                                title="No cost centre yet"
                                hint="Create one to attribute cost."
                            />
                        }
                    />
                )}
            </Panel>

            {budgetDraft === null ? null : (
                <BudgetSheet
                    budget={budgetDraft.budget}
                    costCentres={centres.data?.costCentres ?? []}
                    projects={projects.options}
                    currency={currency}
                    currencies={currencies}
                    onClose={() => {
                        setBudgetDraft(null)
                    }}
                />
            )}

            {priceSheetOpen ? (
                <PriceSheetSheet
                    sheets={sheetsList}
                    currency={activeSheet?.currency ?? currency}
                    currencies={currencies}
                    onClose={() => {
                        setPriceSheetOpen(false)
                    }}
                />
            ) : null}

            {costCentreDraft === null ? null : (
                <CostCentreSheet
                    costCentre={costCentreDraft.centre}
                    onClose={() => {
                        setCostCentreDraft(null)
                    }}
                />
            )}

            {assignTo === null ? null : (
                <CostCentreAssignmentSheet
                    costCentre={assignTo}
                    projects={projects.options}
                    onClose={() => {
                        setAssignTo(null)
                    }}
                />
            )}

            <ConfirmDialog
                open={removingBudget !== null}
                onOpenChange={(open) => {
                    if (!open) setRemovingBudget(null)
                }}
                title="Remove this budget?"
                consequence="Its thresholds and any alert history stop being checked. Past alerts stay recorded."
                confirmLabel="Remove budget"
                pending={removeBudget.pending}
                onConfirm={() => {
                    if (removingBudget !== null) {
                        removeBudget.mutate(removingBudget.id)
                    }
                }}
            />

            <ConfirmDialog
                open={removingCentre !== null}
                onOpenChange={(open) => {
                    if (!open) setRemovingCentre(null)
                }}
                title="Remove this cost centre?"
                consequence="The showback grouping loses this label. A budget scoped to it blocks deletion."
                confirmLabel="Remove cost centre"
                pending={removeCostCentre.pending}
                onConfirm={() => {
                    if (removingCentre !== null) {
                        removeCostCentre.mutate(removingCentre.id)
                    }
                }}
            />
        </PageFrame>
    )
}
