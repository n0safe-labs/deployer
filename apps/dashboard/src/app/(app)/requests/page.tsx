'use client'

import { RefreshCw } from 'lucide-react'
import { useMemo } from 'react'

import type {
    RequestsCount,
    RequestsEvent,
    RequestsMethod,
    RequestsRange,
    RequestsStatusClass,
} from '@deployer/bff-contracts/modules/requests'
import {
    Bytes,
    Button,
    DataTable,
    EmptyState,
    Num,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    SearchInput,
    SegmentedControl,
    Select,
    StatusMark,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { MetricChart } from '@/components/charts/metric-chart'
import { useRequests } from '@/domains/requests/hooks'
import {
    REQUESTS_RANGES,
    REQUESTS_STATUS_CLASSES,
    STATUS_CLASS_LABEL,
    STATUS_CLASS_TONE,
    filterSummary,
    formatDuration,
    formatRate,
    rangeLabel,
    requestsSeries,
    sourceNotice,
    sourceSummary,
} from '@/domains/requests/model'
import { param } from '@/lib/url-state'
import { useUrlState } from '@/lib/use-url-state'

const METHODS: readonly RequestsMethod[] = [
    'GET',
    'HEAD',
    'POST',
    'PUT',
    'PATCH',
    'DELETE',
    'OPTIONS',
]

const RANGE_VALUES = REQUESTS_RANGES.map((entry) => entry.value)
const STATUS_VALUES = REQUESTS_STATUS_CLASSES.map((entry) => entry)
const METHOD_VALUES = ['', ...METHODS] as const

/** The screen's address: window, filters and page size never pollute each other. */
const LIST = {
    range: param.oneOf<RequestsRange>(RANGE_VALUES, '1h'),
    host: param.string(),
    path: param.string(),
    method: param.oneOf<string>(METHOD_VALUES, ''),
    status: param.string(),
    statusClass: param.oneOf<string>(['', ...STATUS_VALUES], ''),
    service: param.string(),
    router: param.string(),
}

const TONE_BAR: Record<'live' | 'motion' | 'fault' | 'idle', string> = {
    live: 'bg-live',
    motion: 'bg-motion',
    fault: 'bg-fault',
    idle: 'bg-muted-foreground',
}

/** An exact status is a three-digit HTTP code, or no filter at all. */
function exactStatus(value: string): number | undefined {
    if (!/^\d{3}$/.test(value)) return undefined
    const status = Number(value)
    return status >= 100 && status <= 599 ? status : undefined
}

function figure(value: number | null, format: 'num' | 'bytes' = 'num') {
    if (value === null) {
        return <span className="text-muted-foreground">Not reported</span>
    }
    return format === 'bytes' ? <Bytes value={value} /> : <Num value={value} />
}

/** A top-N list: the value, the count and a bar relative to the leader. */
function TopList({
    title,
    rows,
    emptyHint,
}: {
    title: string
    rows: readonly RequestsCount[]
    emptyHint: string
}) {
    const top = rows[0]?.count ?? 0
    return (
        <Panel title={title} padded>
            {rows.length === 0 ? (
                <EmptyState title="None in this window" hint={emptyHint} />
            ) : (
                <ol className="space-y-3">
                    {rows.map((row) => (
                        <li key={row.value} className="space-y-1">
                            <div className="flex items-baseline justify-between gap-3">
                                <span className="min-w-0 truncate font-mono text-sm">
                                    {row.value}
                                </span>
                                <Num value={row.count} />
                            </div>
                            <div className="bg-muted h-1 overflow-hidden rounded-full">
                                <div
                                    className="bg-motion h-full rounded-full"
                                    style={{
                                        width: `${String(
                                            top === 0
                                                ? 0
                                                : (row.count / top) * 100
                                        )}%`,
                                    }}
                                />
                            </div>
                        </li>
                    ))}
                </ol>
            )}
        </Panel>
    )
}

export default function RequestsPage() {
    const { state, set, reset } = useUrlState(LIST)
    const query = useRequests({
        range: state.range,
        host: state.host === '' ? undefined : state.host,
        path: state.path === '' ? undefined : state.path,
        method:
            state.method === '' ? undefined : (state.method as RequestsMethod),
        status: exactStatus(state.status),
        statusClass:
            state.statusClass === ''
                ? undefined
                : (state.statusClass as RequestsStatusClass),
        service: state.service === '' ? undefined : state.service,
        router: state.router === '' ? undefined : state.router,
        limit: 100,
    })

    const data = query.data
    const failed = query.isError && data === undefined
    const notice = data === undefined ? null : sourceNotice(data)
    const series = useMemo(
        () => requestsSeries(data?.summary ?? null),
        [data?.summary]
    )
    const filtering =
        state.host !== '' ||
        state.path !== '' ||
        state.method !== '' ||
        state.status !== '' ||
        state.statusClass !== '' ||
        state.service !== '' ||
        state.router !== ''

    const columns: DataTableColumn<RequestsEvent>[] = [
        {
            id: 'time',
            header: 'Time',
            width: '9rem',
            cell: (row) => <Time value={row.occurredAt} />,
        },
        {
            id: 'method',
            header: 'Method',
            width: '6rem',
            cell: (row) => (
                <span className="font-mono text-xs">{row.method}</span>
            ),
        },
        {
            id: 'host',
            header: 'Host',
            hideBelow: 'md',
            cell: (row) => (
                <span className="font-mono text-xs">{row.host}</span>
            ),
        },
        {
            id: 'path',
            header: 'Path',
            primary: true,
            cell: (row) => (
                <span className="font-mono text-xs" title={row.path}>
                    {row.path}
                </span>
            ),
        },
        {
            id: 'status',
            header: 'Status',
            width: '7rem',
            cell: (row) => (
                <StatusMark
                    tone={STATUS_CLASS_TONE[row.statusClass]}
                    word={String(row.status)}
                />
            ),
        },
        {
            id: 'duration',
            header: 'Duration',
            align: 'end',
            width: '7rem',
            cell: (row) => formatDuration(row.durationMs),
        },
        {
            id: 'bytes',
            header: 'Bytes',
            align: 'end',
            width: '6rem',
            hideBelow: 'sm',
            cell: (row) => figure(row.bytes, 'bytes'),
        },
        {
            id: 'service',
            header: 'Router / service',
            hideBelow: 'lg',
            cell: (row) => (
                <span className="flex flex-col gap-0.5 font-mono text-xs">
                    <span>{row.router ?? '—'}</span>
                    <span className="text-muted-foreground">
                        {row.service ?? '—'}
                    </span>
                </span>
            ),
        },
        {
            id: 'client',
            header: 'Client',
            hideBelow: 'lg',
            cell: (row) => (
                <span className="font-mono text-xs">
                    {row.clientAddress ?? '—'}
                </span>
            ),
        },
    ]

    const showData =
        data !== undefined &&
        (data.status === 'live' || data.status === 'empty')

    return (
        <PageFrame>
            <PageHeader
                title="Requests"
                description="What the ingress actually answered, read from Traefik's JSON access log. Paths are stored without query strings; a source without access logs is shown as not configured, never as zero traffic."
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <SegmentedControl
                            aria-label="Window"
                            value={state.range}
                            onValueChange={(value) => {
                                set({ range: value as RequestsRange })
                            }}
                            options={REQUESTS_RANGES.map((entry) => ({
                                value: entry.value,
                                label: entry.label,
                            }))}
                        />
                        <Button
                            size="sm"
                            loading={query.isFetching}
                            iconStart={<RefreshCw aria-hidden />}
                            onClick={() => {
                                void query.refetch()
                            }}
                        >
                            Refresh
                        </Button>
                    </div>
                }
            />

            {data !== undefined ? (
                <p className="text-muted-foreground text-sm">
                    {rangeLabel(data.range)} · {filterSummary(data.applied)} ·{' '}
                    {sourceSummary(data.source)}
                    {data.source?.lastEventAt !== null &&
                    data.source?.lastEventAt !== undefined ? (
                        <>
                            {' '}
                            · last event{' '}
                            <Time value={data.source.lastEventAt} />
                        </>
                    ) : null}
                </p>
            ) : null}

            {data?.truncated === true ? (
                <p className="rounded-md border border-dashed px-4 py-3 text-sm">
                    The aggregate sample is full. Figures cover the newest{' '}
                    <Num value={data.source?.maxRows ?? 0} /> matching requests;
                    narrow the window or a filter to read the whole period.
                </p>
            ) : null}

            {failed ? (
                <Panel padded>
                    <ReadError
                        what="the requests"
                        onRetry={() => {
                            void query.refetch()
                        }}
                    />
                </Panel>
            ) : null}

            {data === undefined && query.isPending ? (
                <Panel padded>
                    <p className="text-muted-foreground text-sm">
                        Reading the ingress log…
                    </p>
                </Panel>
            ) : null}

            {notice !== null ? (
                <Panel padded>
                    <EmptyState title={notice.title} hint={notice.hint} />
                </Panel>
            ) : null}

            {showData && data.summary !== null ? (
                <>
                    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
                        <Panel title="Requests" padded>
                            <p className="text-2xl font-semibold">
                                <Num value={data.summary.total} />
                            </p>
                        </Panel>
                        <Panel title="Error rate" padded>
                            <p className="text-2xl font-semibold">
                                {formatRate(data.summary.errorRate)}
                            </p>
                            <p className="text-muted-foreground text-sm">
                                <Num value={data.summary.errors} /> 5xx
                            </p>
                        </Panel>
                        <Panel title="p50 latency" padded>
                            <p className="text-2xl font-semibold">
                                {formatDuration(data.summary.p50DurationMs)}
                            </p>
                        </Panel>
                        <Panel title="p95 latency" padded>
                            <p className="text-2xl font-semibold">
                                {formatDuration(data.summary.p95DurationMs)}
                            </p>
                        </Panel>
                        <Panel title="Response bytes" padded>
                            <p className="text-2xl font-semibold">
                                {figure(data.summary.bytes, 'bytes')}
                            </p>
                        </Panel>
                    </div>

                    <Panel
                        title="Requests over time"
                        description={`${rangeLabel(data.range)} in ${String(data.summary.timeline.length)} buckets. 5xx is the fault line, not every 4xx.`}
                    >
                        {series === null ? (
                            <EmptyState
                                title="No timeline"
                                hint="The window is too short to draw a line. Widen it."
                            />
                        ) : (
                            <div className="p-4">
                                <MetricChart
                                    title={`Requests, ${rangeLabel(data.range)}`}
                                    series={[
                                        {
                                            id: 'requests',
                                            label: 'Requests',
                                            values: series.requests,
                                            tone: 'live',
                                        },
                                        {
                                            id: 'errors',
                                            label: '5xx',
                                            values: series.errors,
                                            tone: 'fault',
                                        },
                                    ]}
                                    times={series.times}
                                    filled={false}
                                    format={(value) =>
                                        String(Math.round(value))
                                    }
                                />
                            </div>
                        )}
                    </Panel>

                    <div className="grid gap-4 lg:grid-cols-2">
                        <Panel
                            title="Status classes"
                            description="Every class is shown, including the empty ones; the bar is its share of this window."
                            padded
                        >
                            <div className="space-y-4">
                                {data.summary.statusClasses.map((entry) => (
                                    <div
                                        key={entry.statusClass}
                                        className="space-y-1"
                                    >
                                        <div className="flex items-baseline justify-between gap-3">
                                            <span className="flex items-center gap-2">
                                                <StatusMark
                                                    tone={
                                                        STATUS_CLASS_TONE[
                                                            entry.statusClass
                                                        ]
                                                    }
                                                    word={entry.statusClass}
                                                />
                                                <span className="text-muted-foreground text-sm">
                                                    {
                                                        STATUS_CLASS_LABEL[
                                                            entry.statusClass
                                                        ]
                                                    }
                                                </span>
                                            </span>
                                            <span className="text-sm">
                                                <Num value={entry.count} /> ·{' '}
                                                {formatRate(entry.rate)}
                                            </span>
                                        </div>
                                        <div className="bg-muted h-1.5 overflow-hidden rounded-full">
                                            <div
                                                className={`${TONE_BAR[STATUS_CLASS_TONE[entry.statusClass]]} h-full rounded-full`}
                                                style={{
                                                    width: `${String(
                                                        entry.rate * 100
                                                    )}%`,
                                                }}
                                            />
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </Panel>

                        <TopList
                            title="Top hosts"
                            rows={data.summary.topHosts}
                            emptyHint="No host matched this window."
                        />
                    </div>

                    <div className="grid gap-4 lg:grid-cols-2">
                        <TopList
                            title="Top paths"
                            rows={data.summary.topPaths}
                            emptyHint="No path matched this window."
                        />
                        <TopList
                            title="Top routers"
                            rows={data.summary.topRouters}
                            emptyHint="No Traefik router matched this window."
                        />
                    </div>

                    <Panel
                        title="Recent requests"
                        description="Newest first. The query string is never stored; a path that carried a credential is redacted."
                    >
                        <DataTable
                            caption="Recent ingress requests"
                            rows={data.events}
                            getRowId={(row) => row.id}
                            columns={columns}
                            loading={query.isPending}
                            maxHeight="none"
                            empty={
                                <EmptyState
                                    title="No matching requests"
                                    hint="The ingress answered nothing with these filters in this window."
                                />
                            }
                            toolbar={
                                <div className="flex flex-wrap items-center gap-2">
                                    <SearchInput
                                        value={state.host}
                                        onValueChange={(host) => {
                                            set({ host })
                                        }}
                                        placeholder="Host"
                                        aria-label="Filter by host"
                                    />
                                    <SearchInput
                                        value={state.path}
                                        onValueChange={(path) => {
                                            set({ path })
                                        }}
                                        placeholder="Path contains…"
                                        aria-label="Filter by path"
                                        debounceMs={250}
                                    />
                                    <SearchInput
                                        value={state.service}
                                        onValueChange={(service) => {
                                            set({ service })
                                        }}
                                        placeholder="Service"
                                        aria-label="Filter by Traefik service"
                                    />
                                    <SearchInput
                                        value={state.status}
                                        onValueChange={(status) => {
                                            set({ status })
                                        }}
                                        placeholder="Status"
                                        aria-label="Filter by exact status"
                                        inputMode="numeric"
                                    />
                                    <Select
                                        value={state.method}
                                        onValueChange={(method) => {
                                            set({ method })
                                        }}
                                        options={[
                                            {
                                                value: '',
                                                label: 'All methods',
                                            },
                                            ...METHODS.map((method) => ({
                                                value: method,
                                                label: method,
                                            })),
                                        ]}
                                        aria-label="Filter by method"
                                    />
                                    <Select
                                        value={state.statusClass}
                                        onValueChange={(statusClass) => {
                                            set({ statusClass })
                                        }}
                                        options={[
                                            {
                                                value: '',
                                                label: 'All statuses',
                                            },
                                            ...REQUESTS_STATUS_CLASSES.map(
                                                (statusClass) => ({
                                                    value: statusClass,
                                                    label: `${statusClass} ${STATUS_CLASS_LABEL[statusClass]}`,
                                                })
                                            ),
                                        ]}
                                        aria-label="Filter by status class"
                                    />
                                    <Button
                                        variant="quiet"
                                        size="sm"
                                        disabled={!filtering}
                                        onClick={reset}
                                    >
                                        Clear
                                    </Button>
                                </div>
                            }
                        />
                    </Panel>
                </>
            ) : null}
        </PageFrame>
    )
}
