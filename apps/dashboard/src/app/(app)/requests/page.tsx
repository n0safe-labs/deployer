'use client'

import { RefreshCw } from 'lucide-react'
import { useMemo } from 'react'

import type {
    RequestsCount,
    RequestsDetail,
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
    Sheet,
    SheetContent,
    StatusMark,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { MetricChart } from '@/components/charts/metric-chart'
import {
    useRequestDetail,
    useRequests,
    useRequestsStream,
} from '@/domains/requests/hooks'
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
import { savedViewAllowedFilterKeys } from '@deployer/bff-contracts/modules/saved-views'
import { SavedViewControls } from '@/domains/saved-views/components/saved-view-controls'
import { serialiseFilters } from '@/domains/saved-views/models'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { Logs, NetworkRoutes } from '@/routes'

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

/** The screen's address: window, filters and the open detail never pollute each other. */
const LIST = {
    range: param.oneOf<RequestsRange>(RANGE_VALUES, '1h'),
    host: param.string(),
    path: param.string(),
    method: param.oneOf<string>(METHOD_VALUES, ''),
    status: param.string(),
    statusClass: param.oneOf<string>(['', ...STATUS_VALUES], ''),
    service: param.string(),
    router: param.string(),
    /** `?request=<id>`: a real deep link that opens the detail drawer. */
    request: param.string(),
}

const TONE_BAR: Record<'live' | 'motion' | 'fault' | 'idle', string> = {
    live: 'bg-live',
    motion: 'bg-motion',
    fault: 'bg-fault',
    idle: 'bg-muted-foreground',
}

function savedString(value: unknown): string {
    return typeof value === 'string' ? value : ''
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

function HeaderTable({
    title,
    headers,
}: {
    title: string
    headers: Record<string, string> | null
}) {
    const entries = headers === null ? [] : Object.entries(headers)
    return (
        <div className="space-y-2">
            <h3 className="text-sm font-medium">{title}</h3>
            {entries.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                    Not emitted by the access log.
                </p>
            ) : (
                <dl className="divide-border divide-y rounded-md border text-xs">
                    {entries.map(([name, value]) => (
                        <div
                            key={name}
                            className="grid gap-1 px-3 py-2 sm:grid-cols-[12rem_1fr]"
                        >
                            <dt className="text-muted-foreground font-mono">
                                {name}
                            </dt>
                            <dd className="font-mono break-all whitespace-pre-wrap">
                                {value}
                            </dd>
                        </div>
                    ))}
                </dl>
            )}
        </div>
    )
}

function BodyBlock({ title, body }: { title: string; body: string | null }) {
    return (
        <div className="space-y-2">
            <h3 className="text-sm font-medium">{title}</h3>
            {body === null ? (
                <p className="text-muted-foreground text-sm">
                    The ingress did not emit a body for this request.
                </p>
            ) : (
                <pre className="bg-muted max-h-80 overflow-auto rounded-md p-3 font-mono text-xs break-all whitespace-pre-wrap">
                    {body}
                </pre>
            )}
        </div>
    )
}

function RequestsDetailSheet({
    eventId,
    open,
    onOpenChange,
}: {
    eventId: string | null
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const query = useRequestDetail(open ? eventId : null)
    const detail: RequestsDetail | undefined = query.data
    return (
        <Sheet open={open} onOpenChange={onOpenChange}>
            <SheetContent
                title="Request detail"
                description="The access-log fields plus the redacted capture. A value the runtime could not redact is never stored."
                size="lg"
            >
                {query.isPending && open ? (
                    <p className="text-muted-foreground text-sm">
                        Reading the stored detail…
                    </p>
                ) : null}
                {query.isError ? (
                    <ReadError
                        what="the request detail"
                        onRetry={() => {
                            void query.refetch()
                        }}
                    />
                ) : null}
                {detail !== undefined ? (
                    <div className="space-y-5">
                        <dl className="grid gap-2 text-sm sm:grid-cols-2">
                            <div>
                                <dt className="text-muted-foreground">When</dt>
                                <dd>
                                    <Time value={detail.event.occurredAt} />
                                </dd>
                            </div>
                            <div>
                                <dt className="text-muted-foreground">
                                    Request
                                </dt>
                                <dd className="font-mono text-xs">
                                    {detail.event.method} {detail.event.host}
                                    {detail.event.path}
                                </dd>
                            </div>
                            <div>
                                <dt className="text-muted-foreground">
                                    Status
                                </dt>
                                <dd>{detail.event.status}</dd>
                            </div>
                            <div>
                                <dt className="text-muted-foreground">
                                    Duration
                                </dt>
                                <dd>
                                    {formatDuration(detail.event.durationMs)}
                                </dd>
                            </div>
                            <div>
                                <dt className="text-muted-foreground">
                                    Router / service
                                </dt>
                                <dd className="font-mono text-xs">
                                    {detail.event.router === null ? (
                                        '—'
                                    ) : (
                                        <AppLink
                                            href={NetworkRoutes()}
                                            className="underline underline-offset-2"
                                            title="Open the network routes"
                                        >
                                            {detail.event.router}
                                        </AppLink>
                                    )}{' '}
                                    / {detail.event.service ?? '—'}
                                </dd>
                            </div>
                            <div>
                                <dt className="text-muted-foreground">
                                    Client
                                </dt>
                                <dd className="font-mono text-xs">
                                    {detail.event.clientAddress ?? '—'}
                                </dd>
                            </div>
                            <div>
                                <dt className="text-muted-foreground">
                                    Request id
                                </dt>
                                <dd className="font-mono text-xs">
                                    {detail.event.requestId === null ? (
                                        '—'
                                    ) : (
                                        <AppLink
                                            href={Logs(undefined, {
                                                q: detail.event.requestId,
                                            })}
                                            className="underline underline-offset-2"
                                            title="Search the logs for this request id"
                                        >
                                            {detail.event.requestId}
                                        </AppLink>
                                    )}
                                </dd>
                            </div>
                            <div>
                                <dt className="text-muted-foreground">
                                    User agent
                                </dt>
                                <dd className="font-mono text-xs break-all">
                                    {detail.event.userAgent ?? '—'}
                                </dd>
                            </div>
                        </dl>
                        {detail.capture === null ? (
                            <EmptyState
                                title="No capture was stored"
                                hint="The ingress only emits headers and bodies when its access log is configured with capture fields."
                            />
                        ) : (
                            <>
                                <p className="text-muted-foreground text-xs">
                                    Captured{' '}
                                    <Time value={detail.capture.capturedAt} />
                                    {detail.capture.truncated
                                        ? ' · a value hit the capture cap and was shortened'
                                        : ' · every value is within the cap'}
                                </p>
                                <HeaderTable
                                    title="Request headers"
                                    headers={detail.capture.requestHeaders}
                                />
                                <HeaderTable
                                    title="Response headers"
                                    headers={detail.capture.responseHeaders}
                                />
                                <BodyBlock
                                    title="Request body"
                                    body={detail.capture.requestBody}
                                />
                                <BodyBlock
                                    title="Response body"
                                    body={detail.capture.responseBody}
                                />
                            </>
                        )}
                    </div>
                ) : null}
            </SheetContent>
        </Sheet>
    )
}

export default function RequestsPage() {
    const { state, set, reset } = useUrlState(LIST)
    const selected = state.request === '' ? null : state.request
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
    const pages = query.data?.pages
    const newest = pages?.[0]
    const live = useRequestsStream(
        {
            host: state.host === '' ? undefined : state.host,
            path: state.path === '' ? undefined : state.path,
            method:
                state.method === ''
                    ? undefined
                    : (state.method as RequestsMethod),
            status: exactStatus(state.status),
            statusClass:
                state.statusClass === ''
                    ? undefined
                    : (state.statusClass as RequestsStatusClass),
            service: state.service === '' ? undefined : state.service,
            router: state.router === '' ? undefined : state.router,
        },
        newest?.events[0]?.occurredAt ?? null,
        newest !== undefined
    )

    const data = newest
    const failed = query.isError && data === undefined
    const notice = data === undefined ? null : sourceNotice(data)
    const series = useMemo(
        () => requestsSeries(data?.summary ?? null),
        [data?.summary]
    )
    const events = useMemo(() => {
        const byId = new Map<string, RequestsEvent>()
        // Newest page first, then each older page the operator loaded. The live
        // tail may overlap a page; the id is the one identity, so it wins.
        for (const page of pages ?? []) {
            for (const event of page.events) byId.set(event.id, event)
        }
        for (const event of live.events) byId.set(event.id, event)
        return [...byId.values()].sort((left, right) =>
            right.occurredAt.localeCompare(left.occurredAt)
        )
    }, [pages, live.events])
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
            id: 'capture',
            header: 'Capture',
            width: '7rem',
            hideBelow: 'md',
            cell: (row) =>
                row.captured ? (
                    <StatusMark tone="idle" word="stored" />
                ) : (
                    <span className="text-muted-foreground">—</span>
                ),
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
                description="What the ingress actually answered, read from Traefik's JSON access log. Paths are stored without query strings; an ingress without access logs says so instead of charting zero traffic."
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <StatusMark
                            tone={
                                live.error !== null
                                    ? 'fault'
                                    : live.connected
                                      ? 'live'
                                      : 'idle'
                            }
                            word={
                                live.error !== null
                                    ? 'Stream error'
                                    : live.connected
                                      ? 'Live'
                                      : 'Paused'
                            }
                        />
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
                            rows={events}
                            getRowId={(row) => row.id}
                            columns={columns}
                            loading={query.isPending}
                            maxHeight="none"
                            onRowClick={(row) => {
                                set({ request: row.id })
                            }}
                            footer={
                                <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                                    <p className="text-muted-foreground text-sm">
                                        {query.hasNextPage
                                            ? 'Older matching requests are available.'
                                            : 'No older requests in this window.'}
                                    </p>
                                    <div className="flex items-center gap-2">
                                        {query.isFetchNextPageError ? (
                                            <p className="text-fault text-sm">
                                                Could not read the older page.
                                            </p>
                                        ) : null}
                                        {query.hasNextPage ? (
                                            <Button
                                                variant="quiet"
                                                size="sm"
                                                loading={
                                                    query.isFetchingNextPage
                                                }
                                                onClick={() => {
                                                    void query.fetchNextPage()
                                                }}
                                            >
                                                Load older
                                            </Button>
                                        ) : null}
                                    </div>
                                </div>
                            }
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
                                    <SavedViewControls
                                        screen="requests"
                                        currentFilters={serialiseFilters(
                                            savedViewAllowedFilterKeys.requests,
                                            {
                                                range: state.range,
                                                host: state.host,
                                                path: state.path,
                                                method: state.method,
                                                status: state.status,
                                                statusClass: state.statusClass,
                                                service: state.service,
                                                router: state.router,
                                            }
                                        )}
                                        filtersActive={
                                            filtering || state.range !== '1h'
                                        }
                                        onApply={(view) => {
                                            const filters = view.filters
                                            const range = savedString(
                                                filters.range
                                            )
                                            const method = savedString(
                                                filters.method
                                            )
                                            const statusClass = savedString(
                                                filters.statusClass
                                            )
                                            set({
                                                range: (
                                                    RANGE_VALUES as readonly string[]
                                                ).includes(range)
                                                    ? (range as RequestsRange)
                                                    : '1h',
                                                host: savedString(filters.host),
                                                path: savedString(filters.path),
                                                method: (
                                                    METHOD_VALUES as readonly string[]
                                                ).includes(method)
                                                    ? method
                                                    : '',
                                                status: savedString(
                                                    filters.status
                                                ),
                                                statusClass: (
                                                    STATUS_VALUES as readonly string[]
                                                ).includes(statusClass)
                                                    ? statusClass
                                                    : '',
                                                service: savedString(
                                                    filters.service
                                                ),
                                                router: savedString(
                                                    filters.router
                                                ),
                                                request: '',
                                            })
                                        }}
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

            <RequestsDetailSheet
                eventId={selected}
                open={selected !== null}
                onOpenChange={(open) => {
                    if (!open) set({ request: '' })
                }}
            />
        </PageFrame>
    )
}
