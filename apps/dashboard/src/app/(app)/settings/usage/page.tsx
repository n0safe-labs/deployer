'use client'

import { Download, FilePlus2 } from 'lucide-react'
import { useMemo, useState } from 'react'

import { MetricChart } from '@/components/charts/metric-chart'
import { useProjectGroups } from '@/domains/tree/use-project-groups'
import {
    addSchedule,
    downloadText,
    RANGES,
    REPORT_KINDS,
    removeReport,
    removeSchedule,
    reportBody,
    reports,
    schedules,
    startReport,
    toggleSchedule,
    usageRows,
    usageSeries,
    type Report,
    type ReportFormat,
    type ReportKind,
    type ReportSchedule,
    type UsageRange,
    type UsageRow,
} from '@/domains/usage/mock-data'
import { PreviewBadge, PreviewNote } from '@/mocks/preview-note'
import { useStore } from '@/mocks/store'
import { useMockMutation } from '@/mocks/use-mock'

import {
    Bytes,
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    Field,
    FormSheet,
    Num,
    PageFrame,
    PageHeader,
    Panel,
    SegmentedControl,
    Select,
    StatusMark,
    Switch,
    TextInput,
    Time,
    rules,
    useFormState,
    formatBytes,
    type SortState,
} from '@deployer/ui/dashboard'

const KIND_LABEL: Record<ReportKind, string> = {
    usage: 'Resource usage',
    deployments: 'Releases',
    audit: 'Access audit',
}

const FORMAT_OPTIONS = [
    { value: 'csv', label: 'CSV (spreadsheet)' },
    { value: 'json', label: 'JSON' },
]

function GenerateReportSheet({
    open,
    onOpenChange,
    defaultRange,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    defaultRange: UsageRange
}) {
    const [kind, setKind] = useState<ReportKind>('usage')
    const [range, setRange] = useState<UsageRange>(defaultRange)
    const [format, setFormat] = useState<ReportFormat>('csv')

    const generate = useMockMutation({
        label: 'Generate report',
        success: 'Report is being generated',
        run: (input: { kind: ReportKind; range: UsageRange; format: ReportFormat }) => startReport(input),
        onSuccess: () => {
            onOpenChange(false)
        },
    })

    const hint = REPORT_KINDS.find((entry) => entry.value === kind)?.hint

    return (
        <FormSheet
            open={open}
            onOpenChange={onOpenChange}
            title="Generate a report"
            description="The file is built in the background and appears in the list when it is ready."
            submitLabel="Generate report"
            pending={generate.pending}
            onSubmit={() => {
                generate.mutate({ kind, range, format })
            }}
        >
            <Field label="What to include" hint={hint}>
                <Select
                    value={kind}
                    onValueChange={(value) => {
                        setKind(value as ReportKind)
                    }}
                    options={REPORT_KINDS.map((entry) => ({ value: entry.value, label: entry.label }))}
                />
            </Field>
            <Field label="Period" group>
                <SegmentedControl
                    aria-label="Period"
                    value={range}
                    onValueChange={(value) => {
                        setRange(value as UsageRange)
                    }}
                    options={RANGES.map((entry) => ({ value: entry.value, label: entry.label }))}
                />
            </Field>
            <Field label="Format">
                <Select
                    value={format}
                    onValueChange={(value) => {
                        setFormat(value as ReportFormat)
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
    const [kind, setKind] = useState<ReportKind>('usage')
    const [cadence, setCadence] = useState<ReportSchedule['cadence']>('monthly')
    const [format, setFormat] = useState<ReportFormat>('csv')
    const form = useFormState({
        initial: { recipient: '' },
        rules: {
            recipient: [rules.required('Enter who receives it'), rules.email('Enter a valid email address')],
        },
    })

    const create = useMockMutation({
        label: 'Schedule report',
        success: 'Report scheduled',
        run: (input: Omit<ReportSchedule, 'id' | 'enabled'>) => addSchedule(input),
        onSuccess: () => {
            form.reset()
            onOpenChange(false)
        },
    })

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
                create.mutate({ kind, cadence, format, recipient: values.recipient.trim() })
            })}
        >
            <Field label="What to include">
                <Select
                    value={kind}
                    onValueChange={(value) => {
                        setKind(value as ReportKind)
                    }}
                    options={REPORT_KINDS.map((entry) => ({ value: entry.value, label: entry.label }))}
                />
            </Field>
            <Field label="How often" group>
                <SegmentedControl
                    aria-label="How often"
                    value={cadence}
                    onValueChange={(value) => {
                        setCadence(value as ReportSchedule['cadence'])
                    }}
                    options={[
                        { value: 'weekly', label: 'Every Monday' },
                        { value: 'monthly', label: 'First of the month' },
                    ]}
                />
            </Field>
            <Field label="Format">
                <Select
                    value={format}
                    onValueChange={(value) => {
                        setFormat(value as ReportFormat)
                    }}
                    options={FORMAT_OPTIONS}
                />
            </Field>
            <Field label="Send to" error={form.error('recipient')} required>
                <TextInput {...form.bind('recipient')} type="email" autoComplete="off" placeholder="finance@example.com" />
            </Field>
        </FormSheet>
    )
}

function sortRows(rows: UsageRow[], sort: SortState | null): UsageRow[] {
    if (sort === null) return rows
    const key = sort.id as keyof UsageRow
    const factor = sort.direction === 'asc' ? 1 : -1
    return [...rows].sort((a, b) => {
        const left = a[key]
        const right = b[key]
        if (typeof left === 'number' && typeof right === 'number') return (left - right) * factor
        return String(left).localeCompare(String(right)) * factor
    })
}

export default function UsagePage() {
    const [range, setRange] = useState<UsageRange>('30d')
    const [sort, setSort] = useState<SortState | null>({ id: 'cpuHours', direction: 'desc' })
    const [generating, setGenerating] = useState(false)
    const [scheduling, setScheduling] = useState(false)
    const [deleting, setDeleting] = useState<Report | null>(null)
    const [unscheduling, setUnscheduling] = useState<ReportSchedule | null>(null)

    const projects = useProjectGroups()
    const allReports = useStore(reports)
    const allSchedules = useStore(schedules)

    const data = useMemo(() => usageSeries(range), [range])
    const rows = useMemo(
        () => usageRows(projects.items, range),
        [projects.items, range]
    )
    const sorted = useMemo(() => sortRows(rows, sort), [rows, sort])

    const totals = useMemo(
        () => ({
            cpu: data.cpuHours.reduce((sum, value) => sum + value, 0),
            memory: data.memoryGibHours.reduce((sum, value) => sum + value, 0),
            releases: data.deployments.reduce((sum, value) => sum + value, 0),
        }),
        [data]
    )

    const download = (report: Report) => {
        const body = reportBody(report, usageRows(projects.items, report.range))
        downloadText(`${report.kind}-${report.range}.${report.format}`, body.text, body.type)
    }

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
            <PreviewNote what="Usage figures and reports" />

            <Panel
                title="Consumption"
                meta={<PreviewBadge />}
                description={`${totals.cpu.toFixed(0)} CPU hours, ${totals.memory.toFixed(0)} GiB hours of memory and ${String(totals.releases)} releases in the last ${RANGES.find((entry) => entry.value === range)?.label ?? ''}.`}
                actions={
                    <SegmentedControl
                        aria-label="Period"
                        size="sm"
                        value={range}
                        onValueChange={(value) => {
                            setRange(value as UsageRange)
                        }}
                        options={RANGES.map((entry) => ({ value: entry.value, label: entry.label }))}
                    />
                }
                padded
            >
                <div className="grid gap-8 lg:grid-cols-2">
                    <MetricChart
                        title="CPU hours per day"
                        series={[{ id: 'cpu', label: 'CPU', values: data.cpuHours, tone: 'live' }]}
                        times={data.times}
                        format={(value) => `${String(Math.round(value))} h`}
                    />
                    <MetricChart
                        title="Memory GiB hours per day"
                        series={[{ id: 'mem', label: 'Memory', values: data.memoryGibHours, tone: 'live' }]}
                        times={data.times}
                        format={(value) => `${String(Math.round(value))} GiB·h`}
                    />
                    <MetricChart
                        title="Outbound traffic per day"
                        series={[{ id: 'egress', label: 'Egress', values: data.egressGib, tone: 'idle' }]}
                        times={data.times}
                        format={(value) => formatBytes(value * 1024 ** 3)}
                    />
                    <MetricChart
                        title="Releases per day"
                        series={[{ id: 'releases', label: 'Releases', values: data.deployments, tone: 'motion' }]}
                        times={data.times}
                        filled={false}
                        format={(value) => String(Math.round(value))}
                    />
                </div>
            </Panel>

            <Panel title="By group" meta={<PreviewBadge />}>
                <DataTable
                    caption="Resource use by top-level group"
                    rows={sorted}
                    getRowId={(row) => row.projectId}
                    sort={sort}
                    onSortChange={setSort}
                    columns={[
                        { id: 'name', header: 'Group', primary: true, sortable: true, cell: (row) => row.name },
                        { id: 'cpuHours', header: 'CPU hours', align: 'end', sortable: true, cell: (row) => <Num value={row.cpuHours} /> },
                        { id: 'memoryGibHours', header: 'Memory GiB·h', align: 'end', sortable: true, hideBelow: 'sm', cell: (row) => <Num value={row.memoryGibHours} /> },
                        { id: 'storageBytes', header: 'Storage', align: 'end', sortable: true, hideBelow: 'md', cell: (row) => <Bytes value={row.storageBytes} /> },
                        { id: 'egressBytes', header: 'Traffic out', align: 'end', sortable: true, hideBelow: 'md', cell: (row) => <Bytes value={row.egressBytes} /> },
                        { id: 'deployments', header: 'Releases', align: 'end', sortable: true, cell: (row) => <Num value={row.deployments} /> },
                    ]}
                    loading={!projects.ready}
                    empty={
                        <EmptyState
                            title="No group to report on"
                            hint="Usage appears here once a group has services running."
                        />
                    }
                />
            </Panel>

            <Panel title="Reports" meta={<PreviewBadge />}>
                <DataTable
                    caption="Generated reports"
                    rows={allReports}
                    getRowId={(row) => row.id}
                    columns={[
                        { id: 'kind', header: 'Report', primary: true, cell: (row) => KIND_LABEL[row.kind] },
                        { id: 'range', header: 'Period', hideBelow: 'sm', cell: (row) => RANGES.find((entry) => entry.value === row.range)?.label ?? row.range },
                        { id: 'format', header: 'Format', hideBelow: 'md', cell: (row) => row.format.toUpperCase() },
                        {
                            id: 'status',
                            header: 'Status',
                            cell: (row) => (
                                <StatusMark
                                    tone={row.status === 'ready' ? 'live' : row.status === 'failed' ? 'fault' : 'motion'}
                                    word={row.status === 'ready' ? 'Ready' : row.status === 'failed' ? 'Failed' : 'Generating'}
                                />
                            ),
                        },
                        { id: 'size', header: 'Size', align: 'end', hideBelow: 'md', cell: (row) => <Bytes value={row.sizeBytes} /> },
                        { id: 'createdAt', header: 'Requested', align: 'end', cell: (row) => <Time value={row.createdAt} /> },
                        {
                            id: 'download',
                            header: 'File',
                            align: 'end',
                            cell: (row) => (
                                <Button
                                    size="sm"
                                    variant="secondary"
                                    iconStart={<Download aria-hidden />}
                                    disabled={row.status !== 'ready'}
                                    onClick={() => {
                                        download(row)
                                    }}
                                >
                                    Download
                                </Button>
                            ),
                        },
                    ]}
                    rowActions={(row) => [
                        { label: 'Delete report', tone: 'danger', onSelect: () => { setDeleting(row) } },
                    ]}
                    rowActionsLabel={(row) => `Actions for the ${KIND_LABEL[row.kind].toLowerCase()} report`}
                    empty={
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
                    }
                />
            </Panel>

            <Panel
                title="Scheduled reports"
                meta={<PreviewBadge />}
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
                {allSchedules.length === 0 ? (
                    <EmptyState
                        title="Nothing is scheduled"
                        hint="A scheduled report is generated for you and emailed on the first of the month or every Monday."
                    />
                ) : (
                    <ul className="divide-border divide-y">
                        {allSchedules.map((schedule) => (
                            <li key={schedule.id} className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
                                <div className="min-w-0 flex-1">
                                    <p className="font-medium">{KIND_LABEL[schedule.kind]}</p>
                                    <p className="text-muted-foreground text-sm">
                                        {schedule.cadence === 'weekly' ? 'Every Monday' : 'First of the month'} as{' '}
                                        {schedule.format.toUpperCase()}, sent to {schedule.recipient}
                                    </p>
                                </div>
                                <Switch
                                    aria-label={`${schedule.enabled ? 'Pause' : 'Resume'} the ${KIND_LABEL[schedule.kind].toLowerCase()} schedule`}
                                    checked={schedule.enabled}
                                    onCheckedChange={(checked) => {
                                        toggleSchedule(schedule.id, checked)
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
            </Panel>

            <GenerateReportSheet open={generating} onOpenChange={setGenerating} defaultRange={range} />
            <ScheduleSheet open={scheduling} onOpenChange={setScheduling} />

            <ConfirmDialog
                open={deleting !== null}
                onOpenChange={(open) => {
                    if (!open) setDeleting(null)
                }}
                title={`Delete the ${deleting ? KIND_LABEL[deleting.kind].toLowerCase() : ''} report?`}
                consequence="The generated file is removed. You can generate it again at any time."
                confirmLabel="Delete report"
                destructive
                onConfirm={() => {
                    if (deleting) removeReport(deleting.id)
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
                    if (unscheduling) removeSchedule(unscheduling.id)
                }}
            />
        </PageFrame>
    )
}
