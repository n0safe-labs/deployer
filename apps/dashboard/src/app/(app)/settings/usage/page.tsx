'use client'

import { Download, FilePlus2 } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'

import type {
    UsageGroupRow,
    UsageReport,
    UsageReportFormat,
    UsageReportKind,
    UsageRange,
    UsageSchedule,
    UsageSource,
} from '@deployer/bff-contracts'
import {
    Bytes,
    Button,
    clampOffset,
    ConfirmDialog,
    DataTable,
    EmptyState,
    Field,
    FormSheet,
    listSources,
    NotChecked,
    Num,
    PageFrame,
    PageHeader,
    Pagination,
    Panel,
    SearchInput,
    SegmentedControl,
    Select,
    StatusMark,
    Switch,
    TextInput,
    Time,
    rules,
    useFormState,
    type SortState,
} from '@deployer/ui/dashboard'

import { MetricChart } from '@/components/charts/metric-chart'
import {
    useCreateSchedule,
    useDeleteReport,
    useDeleteSchedule,
    useDownloadReport,
    useGenerateReport,
    useUpdateSchedule,
    useUsage,
} from '@/domains/usage/hooks'
import {
    CADENCE_LABEL,
    KIND_LABEL,
    RANGES,
    REPORT_KINDS,
    rangeLabel,
} from '@/domains/usage/labels'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { SettingsUsageBilling } from '@/routes'

import { SourceGate } from '../_components/source-gate'

type IdentityReportKind = Exclude<UsageReportKind, 'slo' | 'incident'>

const FORMAT_OPTIONS = [
    { value: 'csv', label: 'CSV (spreadsheet)' },
    { value: 'json', label: 'JSON' },
]

/** A scheduled report can be sent as CSV or the rendered PDF. */
const SCHEDULE_FORMAT_OPTIONS = [
    { value: 'csv', label: 'CSV (spreadsheet)' },
    { value: 'pdf', label: 'PDF (rendered)' },
]

const WORDS: Record<UsageSource, string> = {
    deployments: 'the deployment figures',
    reports: 'the reports',
    schedules: 'the schedules',
}

const RANGE_VALUES: readonly UsageRange[] = RANGES.map((entry) => entry.value)

/** The screen's address: the window, both table sorts, and the report list's search and paging. */
const LIST = {
    range: param.oneOf<UsageRange>(RANGE_VALUES, '30d'),
    sort: param.sort({ id: 'releases', direction: 'desc' }),
    q: param.string(),
    reportSort: param.sort({ id: 'createdAt', direction: 'desc' }),
    offset: param.int(0, { min: 0 }),
    limit: param.int(20, { min: 1, max: 100 }),
}

/** A null figure has no source, which is not the same as a measured zero. */
function Figure({ value }: { value: number | null }) {
    return value === null ? (
        <span className="text-muted-foreground">Not reported</span>
    ) : (
        <Num value={value} />
    )
}

function ByteFigure({ value }: { value: number | null }) {
    return value === null ? (
        <span className="text-muted-foreground">Not reported</span>
    ) : (
        <Bytes value={value} />
    )
}

/** One compact line for series no source records, never a reserved chart height. */
function NotReported({ what }: { what: readonly string[] }) {
    if (what.length === 0) return null
    return (
        <p className="text-muted-foreground rounded-md border border-dashed px-4 py-3 text-sm">
            Not reported: {listSources(what)}. No source records{' '}
            {what.length === 1 ? 'it' : 'them'}.
        </p>
    )
}

/** The stored status as the screen words it; the search box matches either form. */
function reportStatus(status: UsageReport['status']): {
    tone: 'live' | 'fault' | 'motion'
    word: string
} {
    if (status === 'completed') return { tone: 'live', word: 'Ready' }
    if (status === 'failed') return { tone: 'fault', word: 'Failed' }
    return { tone: 'motion', word: 'Generating' }
}

function dayOf(value: string): string {
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? '—' : date.toISOString().slice(0, 10)
}

function GenerateReportSheet({
    open,
    onOpenChange,
    defaultRange,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    defaultRange: UsageRange
}) {
    const [kind, setKind] = useState<IdentityReportKind>('usage')
    const [range, setRange] = useState<UsageRange>(defaultRange)
    const [format, setFormat] = useState<UsageReportFormat>('csv')

    const generate = useGenerateReport()

    const hint = REPORT_KINDS.find((entry) => entry.value === kind)?.hint

    return (
        <FormSheet
            open={open}
            onOpenChange={onOpenChange}
            title="Generate a report"
            description="The file is built from stored data and appears in the list when it is ready."
            submitLabel="Generate report"
            pending={generate.pending}
            onSubmit={() => {
                generate.mutate(
                    {
                        kind,
                        range,
                        // `pdf` is legacy on the stored rows; generation offers the two live formats.
                        format: format === 'pdf' ? 'csv' : format,
                    },
                    {
                        onSuccess: () => {
                            onOpenChange(false)
                        },
                    }
                )
            }}
        >
            <Field label="What to include" hint={hint}>
                <Select
                    value={kind}
                    onValueChange={(value) => {
                        setKind(value as IdentityReportKind)
                    }}
                    options={REPORT_KINDS.map((entry) => ({
                        value: entry.value,
                        label: entry.label,
                    }))}
                />
            </Field>
            <Field label="Period" group>
                <SegmentedControl
                    aria-label="Period"
                    value={range}
                    onValueChange={(value) => {
                        setRange(value as UsageRange)
                    }}
                    options={RANGES.map((entry) => ({
                        value: entry.value,
                        label: entry.label,
                    }))}
                />
            </Field>
            <Field label="Format">
                <Select
                    value={format}
                    onValueChange={(value) => {
                        setFormat(value as UsageReportFormat)
                    }}
                    options={FORMAT_OPTIONS}
                />
            </Field>
        </FormSheet>
    )
}

function ScheduleSheet({
    open,
    onOpenChange,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const [kind, setKind] = useState<IdentityReportKind>('usage')
    const [cadence, setCadence] = useState<'weekly' | 'monthly'>('monthly')
    const [format, setFormat] = useState<'csv' | 'pdf'>('csv')
    const form = useFormState({
        initial: { recipient: '' },
        rules: {
            recipient: [
                rules.required('Enter who receives it'),
                rules.email('Enter a valid email address'),
            ],
        },
    })

    const create = useCreateSchedule()

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) form.reset()
                onOpenChange(next)
            }}
            title="Schedule a report"
            description="A fresh report is generated on the schedule and sent to one address."
            submitLabel="Schedule report"
            pending={create.pending}
            onSubmit={form.submit((values) => {
                create.mutate(
                    {
                        kind,
                        cadence,
                        recipient: values.recipient.trim(),
                        format,
                    },
                    {
                        onSuccess: () => {
                            form.reset()
                            onOpenChange(false)
                        },
                    }
                )
            })}
        >
            <Field label="What to include">
                <Select
                    value={kind}
                    onValueChange={(value) => {
                        setKind(value as IdentityReportKind)
                    }}
                    options={REPORT_KINDS.map((entry) => ({
                        value: entry.value,
                        label: entry.label,
                    }))}
                />
            </Field>
            <Field label="How often" group>
                <SegmentedControl
                    aria-label="How often"
                    value={cadence}
                    onValueChange={(value) => {
                        setCadence(value as 'weekly' | 'monthly')
                    }}
                    options={[
                        { value: 'weekly', label: 'Every Monday' },
                        { value: 'monthly', label: 'First of the month' },
                    ]}
                />
            </Field>
            <Field label="File format" group>
                <SegmentedControl
                    aria-label="File format"
                    value={format}
                    onValueChange={(value) => {
                        setFormat(value as 'csv' | 'pdf')
                    }}
                    options={SCHEDULE_FORMAT_OPTIONS}
                />
            </Field>
            <Field label="Send to" error={form.error('recipient')} required>
                <TextInput
                    {...form.bind('recipient')}
                    type="email"
                    autoComplete="off"
                    placeholder="finance@example.com"
                />
            </Field>
        </FormSheet>
    )
}

function sortRows(
    rows: UsageGroupRow[],
    sort: SortState | null
): UsageGroupRow[] {
    if (sort === null) return rows
    const key = sort.id as keyof UsageGroupRow
    const factor = sort.direction === 'asc' ? 1 : -1
    return [...rows].sort((a, b) => {
        const left = a[key]
        const right = b[key]
        if (typeof left === 'number' && typeof right === 'number') {
            return (left - right) * factor
        }
        if (left === null && right === null) return 0
        if (left === null) return 1
        if (right === null) return -1
        return String(left).localeCompare(String(right)) * factor
    })
}

/** `failed` first, then the reports still being built; the direction flips the whole order. */
const REPORT_STATUS_RANK: Record<UsageReport['status'], number> = {
    failed: 0,
    generating: 1,
    pending: 2,
    completed: 3,
}

function timeOf(value: string | null): number | null {
    if (value === null) return null
    const time = Date.parse(value)
    return Number.isNaN(time) ? null : time
}

function sortReports(
    rows: UsageReport[],
    sort: SortState | null
): UsageReport[] {
    if (sort === null) return rows
    const factor = sort.direction === 'asc' ? 1 : -1
    return [...rows].sort((a, b) => {
        if (sort.id === 'status') {
            return (
                (REPORT_STATUS_RANK[a.status] - REPORT_STATUS_RANK[b.status]) *
                factor
            )
        }
        if (sort.id !== 'createdAt') return 0
        const left = timeOf(a.createdAt)
        const right = timeOf(b.createdAt)
        // A report with no generation time yet stays last in either direction.
        if (left === null && right === null) return 0
        if (left === null) return 1
        if (right === null) return -1
        return (left - right) * factor
    })
}

/**
 * The panel's read state in the order that matters: an unread source is `NotChecked`, never the
 * `ReadError` a failed read gets. An unread block is not drawn as empty or healthy.
 */
function Gate({
    what,
    state,
    onRetry,
    children,
}: {
    what: string
    state: {
        pending: boolean
        notChecked: boolean
        failed: boolean
        denied: boolean
    }
    onRetry: () => void
    children: ReactNode
}) {
    if (state.notChecked) {
        return (
            <div className="p-4">
                <NotChecked sources={[what]} onRetry={onRetry} />
            </div>
        )
    }
    return (
        <SourceGate
            what={what}
            pending={state.pending}
            failed={state.failed}
            denied={state.denied}
            onRetry={onRetry}
        >
            {children}
        </SourceGate>
    )
}

export default function UsagePage() {
    const { state, set } = useUrlState(LIST, { resetKeys: ['offset'] })
    const [generating, setGenerating] = useState(false)
    const [scheduling, setScheduling] = useState(false)
    const [deleting, setDeleting] = useState<UsageReport | null>(null)
    const [unscheduling, setUnscheduling] = useState<UsageSchedule | null>(null)

    const query = useUsage(state.range)
    const data = query.data
    const retry = () => void query.refetch()

    const deleteReport = useDeleteReport()
    const deleteSchedule = useDeleteSchedule()
    const download = useDownloadReport()
    const updateSchedule = useUpdateSchedule()

    const rows = useMemo(
        () => sortRows(data?.groups ?? [], state.sort),
        [data?.groups, state.sort]
    )

    const reports = useMemo(() => {
        const all = data?.reports ?? []
        const needle = state.q.trim().toLowerCase()
        const filtered =
            needle === ''
                ? all
                : all.filter((report) => {
                      const status = reportStatus(report.status)
                      return `${report.name} ${report.status} ${status.word}`
                          .toLowerCase()
                          .includes(needle)
                  })
        return sortReports(filtered, state.reportSort)
    }, [data?.reports, state.q, state.reportSort])
    const reportOffset = clampOffset(state.offset, state.limit, reports.length)
    const reportPage = reports.slice(reportOffset, reportOffset + state.limit)

    const stateOf = (source: UsageSource) => {
        const notChecked = data?.notChecked.includes(source) ?? false
        return {
            pending: query.isPending,
            notChecked,
            failed: !notChecked && query.isError && !data,
            denied: data?.denied.includes(source) ?? false,
        }
    }

    const releases = data?.figures.releases ?? null
    const shownRange = data?.range ?? state.range

    const missingSeries = [
        data?.series.cpu ? null : 'CPU hours',
        data?.series.memory ? null : 'memory hours',
        data?.series.egress ? null : 'outbound traffic',
        data?.series.releases ? null : 'deployments',
    ].filter((entry): entry is string => entry !== null)

    return (
        <PageFrame>
            <PageHeader
                title="Usage and reports"
                description="What this platform consumed, group by group, and the reports built from it. Usage is still metered per project, which is a top-level group."
                actions={
                    <Button
                        variant="primary"
                        iconStart={<FilePlus2 aria-hidden />}
                        onClick={() => {
                            setGenerating(true)
                        }}
                    >
                        Generate report
                    </Button>
                }
            />

            <Panel title="Cost, budgets and billing" padded>
                <p>
                    Cost is rated from the stored metering rollups by the active
                    price sheet; this screen does not price anything. Budgets,
                    price sheets, invoices and the billing account live under{' '}
                    <AppLink
                        href={SettingsUsageBilling()}
                        className="text-primary underline-offset-2 hover:underline"
                    >
                        Billing
                    </AppLink>
                    .
                </p>
            </Panel>

            <Panel
                title="Consumption"
                description={
                    releases === null
                        ? 'What this platform recorded in this period.'
                        : `${String(releases)} deployments in the last ${rangeLabel(shownRange)}.`
                }
                actions={
                    <SegmentedControl
                        aria-label="Period"
                        size="sm"
                        value={state.range}
                        onValueChange={(value) => {
                            set({ range: value as UsageRange })
                        }}
                        options={RANGES.map((entry) => ({
                            value: entry.value,
                            label: entry.label,
                        }))}
                    />
                }
                padded
            >
                <Gate
                    what={WORDS.deployments}
                    state={stateOf('deployments')}
                    onRetry={retry}
                >
                    <div className="space-y-6">
                        {missingSeries.length < 4 ? (
                            <div className="grid gap-8 lg:grid-cols-2">
                                {data?.series.cpu ? (
                                    <MetricChart
                                        title="CPU hours per day"
                                        series={[
                                            {
                                                id: 'cpu',
                                                label: 'CPU',
                                                values: data.series.cpu.values,
                                                tone: 'live',
                                            },
                                        ]}
                                        times={data.series.cpu.times}
                                        format={(value) =>
                                            `${String(Math.round(value))} h`
                                        }
                                    />
                                ) : null}
                                {data?.series.memory ? (
                                    <MetricChart
                                        title="Memory GiB hours per day"
                                        series={[
                                            {
                                                id: 'mem',
                                                label: 'Memory',
                                                values: data.series.memory
                                                    .values,
                                                tone: 'live',
                                            },
                                        ]}
                                        times={data.series.memory.times}
                                        format={(value) =>
                                            `${String(Math.round(value))} GiB·h`
                                        }
                                    />
                                ) : null}
                                {data?.series.egress ? (
                                    <MetricChart
                                        title="Outbound traffic per day"
                                        series={[
                                            {
                                                id: 'egress',
                                                label: 'Egress',
                                                values: data.series.egress
                                                    .values,
                                                tone: 'idle',
                                            },
                                        ]}
                                        times={data.series.egress.times}
                                        format={(value) =>
                                            `${String(Math.round(value))} B`
                                        }
                                    />
                                ) : null}
                                {data?.series.releases ? (
                                    <MetricChart
                                        title="Deployments per day"
                                        series={[
                                            {
                                                id: 'releases',
                                                label: 'Deployments',
                                                values: data.series.releases
                                                    .values,
                                                tone: 'motion',
                                            },
                                        ]}
                                        times={data.series.releases.times}
                                        filled={false}
                                        format={(value) =>
                                            String(Math.round(value))
                                        }
                                    />
                                ) : null}
                            </div>
                        ) : null}
                        <NotReported what={missingSeries} />
                    </div>
                </Gate>
            </Panel>

            <Panel title="By group">
                <Gate
                    what={WORDS.deployments}
                    state={stateOf('deployments')}
                    onRetry={retry}
                >
                    <DataTable
                        caption="Resource use by top-level group"
                        rows={rows}
                        getRowId={(row) => row.key}
                        sort={state.sort}
                        onSortChange={(next) => {
                            set({ sort: next })
                        }}
                        loading={query.isPending}
                        columns={[
                            {
                                id: 'name',
                                header: 'Group',
                                primary: true,
                                sortable: true,
                                cell: (row) => row.name,
                            },
                            {
                                id: 'cpuHours',
                                header: 'CPU hours',
                                align: 'end',
                                sortable: true,
                                cell: (row) => <Figure value={row.cpuHours} />,
                            },
                            {
                                id: 'memoryGibHours',
                                header: 'Memory GiB·h',
                                align: 'end',
                                sortable: true,
                                hideBelow: 'sm',
                                cell: (row) => (
                                    <Figure value={row.memoryGibHours} />
                                ),
                            },
                            {
                                id: 'storageBytes',
                                header: 'Storage',
                                align: 'end',
                                sortable: true,
                                hideBelow: 'md',
                                cell: (row) => (
                                    <ByteFigure value={row.storageBytes} />
                                ),
                            },
                            {
                                id: 'egressBytes',
                                header: 'Traffic out',
                                align: 'end',
                                sortable: true,
                                hideBelow: 'md',
                                cell: (row) => (
                                    <ByteFigure value={row.egressBytes} />
                                ),
                            },
                            {
                                id: 'releases',
                                header: 'Deployments',
                                align: 'end',
                                sortable: true,
                                cell: (row) => <Figure value={row.releases} />,
                            },
                            {
                                id: 'rollbacks',
                                header: 'Rollbacks',
                                align: 'end',
                                sortable: true,
                                hideBelow: 'sm',
                                cell: (row) => <Num value={row.rollbacks} />,
                            },
                        ]}
                        empty={
                            <EmptyState
                                title="No group to report on"
                                hint="Usage appears here once a group has deployments in this period."
                            />
                        }
                    />
                </Gate>
            </Panel>

            <Panel title="Reports">
                <Gate
                    what={WORDS.reports}
                    state={stateOf('reports')}
                    onRetry={retry}
                >
                    <DataTable
                        caption="Generated reports"
                        rows={reportPage}
                        getRowId={(row) => row.id}
                        sort={state.reportSort}
                        onSortChange={(next) => {
                            set({ reportSort: next })
                        }}
                        loading={query.isPending}
                        toolbar={
                            <SearchInput
                                className="max-w-xs"
                                aria-label="Search reports"
                                placeholder="Search by name or status"
                                value={state.q}
                                onValueChange={(q) => {
                                    set({ q })
                                }}
                                debounceMs={250}
                            />
                        }
                        columns={[
                            {
                                id: 'name',
                                header: 'Report',
                                primary: true,
                                cell: (row) => row.name,
                            },
                            {
                                id: 'range',
                                header: 'Period',
                                hideBelow: 'sm',
                                cell: (row) =>
                                    `${dayOf(row.periodStart)} → ${dayOf(row.periodEnd)}`,
                            },
                            {
                                id: 'format',
                                header: 'Format',
                                hideBelow: 'md',
                                cell: (row) => row.format.toUpperCase(),
                            },
                            {
                                id: 'status',
                                header: 'Status',
                                sortable: true,
                                cell: (row) => (
                                    <StatusMark {...reportStatus(row.status)} />
                                ),
                            },
                            {
                                id: 'size',
                                header: 'Size',
                                align: 'end',
                                hideBelow: 'md',
                                cell: (row) => <Bytes value={row.sizeBytes} />,
                            },
                            {
                                id: 'createdAt',
                                header: 'Requested',
                                align: 'end',
                                sortable: true,
                                cell: (row) => <Time value={row.createdAt} />,
                            },
                            {
                                id: 'download',
                                header: 'File',
                                align: 'end',
                                cell: (row) => (
                                    <Button
                                        size="sm"
                                        variant="secondary"
                                        iconStart={<Download aria-hidden />}
                                        disabled={
                                            row.status !== 'completed' ||
                                            download.pending
                                        }
                                        onClick={() => {
                                            download.mutate(row.id)
                                        }}
                                    >
                                        Download
                                    </Button>
                                ),
                            },
                        ]}
                        rowActions={(row) => [
                            {
                                label: 'Delete report',
                                tone: 'danger',
                                onSelect: () => {
                                    setDeleting(row)
                                },
                            },
                        ]}
                        rowActionsLabel={(row) =>
                            `Actions for the ${row.name} report`
                        }
                        empty={
                            state.q !== '' &&
                            (data?.reports.length ?? 0) > 0 ? (
                                <EmptyState
                                    title="No report matches"
                                    hint="Search by report name or status."
                                    action={
                                        <Button
                                            variant="secondary"
                                            onClick={() => {
                                                set({ q: '' })
                                            }}
                                        >
                                            Clear search
                                        </Button>
                                    }
                                />
                            ) : (
                                <EmptyState
                                    title="No report yet"
                                    hint="Generate one to get the numbers as a file you can share."
                                    action={
                                        <Button
                                            variant="secondary"
                                            onClick={() => {
                                                setGenerating(true)
                                            }}
                                        >
                                            Generate report
                                        </Button>
                                    }
                                />
                            )
                        }
                        footer={
                            <Pagination
                                offset={reportOffset}
                                limit={state.limit}
                                total={reports.length}
                                disabled={query.isFetching}
                                onOffsetChange={(offset) => {
                                    set({ offset })
                                }}
                                onLimitChange={(limit) => {
                                    set({ limit, offset: 0 })
                                }}
                            />
                        }
                    />
                </Gate>
            </Panel>

            <Panel
                title="Scheduled reports"
                actions={
                    <Button
                        size="sm"
                        onClick={() => {
                            setScheduling(true)
                        }}
                    >
                        Schedule a report
                    </Button>
                }
            >
                <Gate
                    what={WORDS.schedules}
                    state={stateOf('schedules')}
                    onRetry={retry}
                >
                    {(data?.schedules ?? []).length === 0 ? (
                        <EmptyState
                            title="Nothing is scheduled"
                            hint="A scheduled report is generated for you and emailed on the first of the month or every Monday."
                        />
                    ) : (
                        <ul className="divide-border divide-y">
                            {(data?.schedules ?? []).map((schedule) => (
                                <li
                                    key={schedule.id}
                                    className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3"
                                >
                                    <div className="min-w-0 flex-1">
                                        <p className="font-medium">
                                            {schedule.kind === null
                                                ? schedule.name
                                                : KIND_LABEL[schedule.kind]}
                                        </p>
                                        <p className="text-muted-foreground text-sm">
                                            {schedule.cadence === null
                                                ? 'Paused'
                                                : CADENCE_LABEL[
                                                      schedule.cadence
                                                  ]}
                                            {schedule.recipients.length > 0
                                                ? `, sent to ${schedule.recipients.join(', ')}`
                                                : ''}
                                            {schedule.format === null
                                                ? ''
                                                : ` · ${schedule.format.toUpperCase()}`}
                                        </p>
                                        <p className="text-muted-foreground text-xs">
                                            {schedule.lastDelivery === null
                                                ? 'No run recorded yet.'
                                                : schedule.lastDelivery
                                                        .status === 'delivered'
                                                  ? `Delivered ${new Date(
                                                        schedule.lastDelivery.at
                                                    ).toLocaleString()} for ${schedule.lastDelivery.periodStart.slice(0, 10)} → ${schedule.lastDelivery.periodEnd.slice(0, 10)}.`
                                                  : `Last run failed ${new Date(
                                                        schedule.lastDelivery.at
                                                    ).toLocaleString()}${
                                                        schedule.lastDelivery
                                                            .error === null
                                                            ? '.'
                                                            : `: ${schedule.lastDelivery.error}`
                                                    }`}
                                        </p>
                                    </div>
                                    <Switch
                                        aria-label={`${schedule.enabled ? 'Pause' : 'Resume'} the ${schedule.name}`}
                                        checked={schedule.enabled}
                                        onCheckedChange={(checked) => {
                                            // `daily` is a stored schedule this surface does
                                            // not edit; omitting the cadence keeps it.
                                            updateSchedule.mutate({
                                                id: schedule.id,
                                                enabled: checked,
                                                ...(schedule.cadence ===
                                                    'weekly' ||
                                                schedule.cadence === 'monthly'
                                                    ? {
                                                          cadence:
                                                              schedule.cadence,
                                                      }
                                                    : {}),
                                            })
                                        }}
                                    />
                                    <Button
                                        size="sm"
                                        variant="quiet"
                                        onClick={() => {
                                            setUnscheduling(schedule)
                                        }}
                                    >
                                        Remove
                                    </Button>
                                </li>
                            ))}
                        </ul>
                    )}
                </Gate>
            </Panel>

            <GenerateReportSheet
                open={generating}
                onOpenChange={setGenerating}
                defaultRange={state.range}
            />
            <ScheduleSheet open={scheduling} onOpenChange={setScheduling} />

            <ConfirmDialog
                open={deleting !== null}
                onOpenChange={(open) => {
                    if (!open) setDeleting(null)
                }}
                title="Delete this report?"
                consequence="The generated file is removed. You can generate it again at any time."
                confirmLabel="Delete report"
                destructive
                onConfirm={() => {
                    if (deleting) deleteReport.mutate(deleting.id)
                }}
            />
            <ConfirmDialog
                open={unscheduling !== null}
                onOpenChange={(open) => {
                    if (!open) setUnscheduling(null)
                }}
                title="Remove this schedule?"
                consequence="No more reports are generated or emailed for it. Reports already built stay in the list."
                confirmLabel="Remove schedule"
                destructive
                onConfirm={() => {
                    if (unscheduling) {
                        deleteSchedule.mutate(unscheduling.id)
                    }
                }}
            />
        </PageFrame>
    )
}
