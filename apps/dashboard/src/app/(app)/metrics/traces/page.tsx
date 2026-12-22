'use client'

import { RefreshCw, Search } from 'lucide-react'
import { useState } from 'react'

import type { TraceSearchQuery } from '@deployer/bff-contracts'
import {
    Button,
    DataTable,
    EmptyState,
    Field,
    InlineAlert,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    SearchInput,
    SegmentedControl,
    Select,
    Skeleton,
    StatusMark,
    TextInput,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { isForbiddenError } from '@/lib/errors/http-errors'
import {
    useTraceSearch,
    useTraceStatus,
} from '@/domains/platform-metrics/hooks'
import { TraceExplorerPanel } from '@/domains/traces/components/trace-explorer-panel'
import { tracesCopy } from '@/domains/traces/copy'
import { readErrorFacts } from '@/domains/platform-metrics/model'
import {
    RANGE_PRESETS,
    formatDurationMs,
    rangeOfPreset,
    type RangePreset,
} from '@/domains/platform-metrics/models/observability.model'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { Metrics, MetricsDashboards } from '@/routes'

import { TraceWaterfall } from './_components/trace-waterfall'

const RANGE_VALUES = RANGE_PRESETS.map((entry) => entry.value)
const TRACE_STORES = ['tempo', 'persisted_otlp'] as const
type TraceStore = (typeof TRACE_STORES)[number]

/** Search filters and the selected trace both live in the URL. */
const TRACES = {
    service: param.string(),
    operation: param.string(),
    minDurationMs: param.int(0, { min: 0 }),
    range: param.oneOf<RangePreset>(RANGE_VALUES, '1h'),
    traceId: param.string(),
    store: param.oneOf<TraceStore>(TRACE_STORES, 'tempo'),
}

function TraceStoreSelector({
    value,
    onChange,
}: {
    value: TraceStore
    onChange: (value: TraceStore) => void
}) {
    return (
        <SegmentedControl
            value={value}
            onValueChange={(next) => {
                onChange(next as TraceStore)
            }}
            aria-label={tracesCopy.storeSelectorLabel}
            options={[
                {
                    value: 'tempo',
                    label: tracesCopy.storeOptionTempo,
                },
                {
                    value: 'persisted_otlp',
                    label: tracesCopy.storeOptionPersisted,
                },
            ]}
        />
    )
}

export default function TracesPage() {
    const { state, set } = useUrlState(TRACES)
    if (state.store === 'persisted_otlp') {
        return (
            <PageFrame>
                <PageHeader
                    title={tracesCopy.pageTitle}
                    description={tracesCopy.pageDescription}
                    actions={
                        <TraceStoreSelector
                            value={state.store}
                            onChange={(store) => {
                                set({ store })
                            }}
                        />
                    }
                />
                <TraceExplorerPanel />
            </PageFrame>
        )
    }
    return <TempoTraces />
}

/**
 * Distributed traces from the configured Tempo store.
 *
 * The store's own status is the first thing on the page: "not configured" and
 * "unreachable" are not empty results, and a search that cannot run says so
 * instead of showing an empty table. The window is anchored once per search so a
 * slow answer cannot drift away from the request that produced it.
 */
function TempoTraces() {
    const { state, set } = useUrlState(TRACES)
    const status = useTraceStatus()
    const [anchor, setAnchor] = useState(() => Date.now())

    const reachable =
        status.data !== undefined &&
        status.data.configured &&
        status.data.reachable
    const window = rangeOfPreset(state.range, anchor)
    const input: TraceSearchQuery | null = reachable
        ? {
              service: state.service === '' ? null : state.service,
              operation: state.operation === '' ? null : state.operation,
              minDurationMs:
                  state.minDurationMs === 0 ? null : state.minDurationMs,
              from: window.from,
              to: window.to,
              limit: 50,
          }
        : null
    const search = useTraceSearch(input)

    const runSearch = () => {
        setAnchor(Date.now())
    }
    const refresh = () => {
        setAnchor(Date.now())
        void status.refetch()
        void search.refetch()
    }

    const columns: DataTableColumn<
        NonNullable<typeof search.data>['traces'][number]
    >[] = [
        {
            id: 'root',
            header: 'Trace',
            primary: true,
            cell: (row) => (
                <button
                    type="button"
                    className="min-w-0 text-left"
                    onClick={() => {
                        set({ traceId: row.traceId })
                    }}
                >
                    <span className="block truncate font-medium">
                        {row.rootName}
                    </span>
                    <span className="text-muted-foreground block truncate font-mono text-xs">
                        {row.traceId}
                    </span>
                </button>
            ),
        },
        {
            id: 'service',
            header: 'Service',
            hideBelow: 'sm',
            cell: (row) => row.rootServiceName,
        },
        {
            id: 'started',
            header: 'Started',
            align: 'end',
            hideBelow: 'md',
            cell: (row) => <Time value={row.startedAt} />,
        },
        {
            id: 'duration',
            header: 'Duration',
            align: 'end',
            cell: (row) => (
                <span className="tabular-nums">
                    {formatDurationMs(row.durationMs)}
                </span>
            ),
        },
        {
            id: 'spans',
            header: 'Spans',
            align: 'end',
            hideBelow: 'sm',
            cell: (row) => (
                <span className="tabular-nums">{row.spanCount}</span>
            ),
        },
        {
            id: 'errors',
            header: 'Errors',
            align: 'end',
            cell: (row) =>
                row.errorCount === 0 ? (
                    <span className="text-muted-foreground tabular-nums">
                        0
                    </span>
                ) : (
                    <StatusMark tone="fault" word={String(row.errorCount)} />
                ),
        },
    ]

    return (
        <PageFrame>
            <PageHeader
                title="Traces"
                description="Search the configured trace store for one distributed request, then read its spans in time order."
                meta={
                    status.data === undefined ? null : (
                        <span className="flex flex-wrap items-center gap-2 text-sm">
                            <StatusMark
                                tone={
                                    !status.data.configured
                                        ? 'idle'
                                        : status.data.reachable
                                          ? 'live'
                                          : 'fault'
                                }
                                word={
                                    !status.data.configured
                                        ? 'Not configured'
                                        : status.data.reachable
                                          ? 'Reachable'
                                          : 'Unreachable'
                                }
                            />
                            <span className="text-muted-foreground">
                                Checked <Time value={status.data.checkedAt} />
                            </span>
                        </span>
                    )
                }
                actions={
                    <>
                        <TraceStoreSelector
                            value={state.store}
                            onChange={(store) => {
                                set({ store })
                            }}
                        />
                        <Button asChild variant="quiet">
                            <AppLink href={Metrics()}>Metrics</AppLink>
                        </Button>
                        <Button asChild variant="quiet">
                            <AppLink href={MetricsDashboards()}>
                                Dashboards
                            </AppLink>
                        </Button>
                        <Button
                            variant="secondary"
                            onClick={refresh}
                            loading={status.isFetching || search.isFetching}
                        >
                            <RefreshCw aria-hidden />
                            Refresh
                        </Button>
                    </>
                }
            />

            {status.isError && isForbiddenError(status.error) ? (
                <EmptyState
                    title="You may not read traces"
                    hint="The server refused the trace-store status read. Trace search requires the analytics:read capability; retrying will not change it."
                />
            ) : status.isError ? (
                <ReadError
                    what="the trace store status"
                    onRetry={() => {
                        void status.refetch()
                    }}
                    {...readErrorFacts(status.error)}
                />
            ) : status.data === undefined ? (
                <Skeleton className="h-24 w-full" />
            ) : !status.data.configured ? (
                <InlineAlert tone="warn" title="Trace store">
                    No trace store configured. Set OBSERVABILITY_TRACE_QUERY_URL
                    to Tempo's query API; traces are not being stored.
                </InlineAlert>
            ) : !status.data.reachable ? (
                <InlineAlert tone="warn" title="Trace store">
                    {`Trace store unreachable: ${status.data.error ?? 'no reason given'}. Search is disabled.`}
                </InlineAlert>
            ) : null}

            <Panel
                title="Search"
                description="Filters live in the address. The range is anchored when you search, so the answer cannot drift while it loads."
                padded
            >
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <Field label="Service">
                        <SearchInput
                            value={state.service}
                            onValueChange={(service) => {
                                set({ service, traceId: '' })
                            }}
                            placeholder="Any service"
                            debounceMs={250}
                        />
                    </Field>
                    <Field label="Operation">
                        <SearchInput
                            value={state.operation}
                            onValueChange={(operation) => {
                                set({ operation, traceId: '' })
                            }}
                            placeholder="Any operation"
                            debounceMs={250}
                        />
                    </Field>
                    <Field
                        label="Minimum duration (ms)"
                        hint="Leave empty for any duration."
                    >
                        <TextInput
                            inputMode="numeric"
                            value={
                                state.minDurationMs === 0
                                    ? ''
                                    : String(state.minDurationMs)
                            }
                            onChange={(event) => {
                                const digits = event.target.value.replaceAll(
                                    /[^0-9]/g,
                                    ''
                                )
                                set({
                                    minDurationMs:
                                        digits === ''
                                            ? 0
                                            : Number.parseInt(digits, 10),
                                    traceId: '',
                                })
                            }}
                        />
                    </Field>
                    <Field label="Range">
                        <Select
                            value={state.range}
                            onValueChange={(range) => {
                                set({
                                    range: range as RangePreset,
                                    traceId: '',
                                })
                            }}
                            options={RANGE_PRESETS.map((entry) => ({
                                value: entry.value,
                                label: entry.label,
                            }))}
                        />
                    </Field>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                    <Button
                        onClick={runSearch}
                        disabled={!reachable}
                        loading={search.isFetching}
                    >
                        <Search aria-hidden />
                        Search
                    </Button>
                    <Button
                        variant="quiet"
                        onClick={() => {
                            void status.refetch()
                        }}
                        loading={status.isFetching}
                    >
                        Check store
                    </Button>
                    {!reachable ? (
                        <span className="text-muted-foreground text-sm">
                            Search is disabled until the store is configured and
                            reachable.
                        </span>
                    ) : null}
                </div>
            </Panel>

            {!reachable ? null : (
                <Panel
                    title="Results"
                    meta={
                        search.data === undefined
                            ? undefined
                            : `${String(search.data.traces.length)}${search.data.truncated ? '+' : ''}`
                    }
                    description="Newest first, at most 50. Select a trace to read its spans."
                >
                    {search.isError && isForbiddenError(search.error) ? (
                        <EmptyState
                            title="You may not read traces"
                            hint="The server refused this search. Trace search requires the analytics:read capability; retrying will not change it."
                        />
                    ) : search.isError ? (
                        <div className="p-4">
                            <ReadError
                                what="the traces"
                                onRetry={() => {
                                    void search.refetch()
                                }}
                                {...readErrorFacts(search.error)}
                            />
                        </div>
                    ) : search.data === undefined ? (
                        <div className="p-4">
                            <Skeleton className="h-40 w-full" />
                        </div>
                    ) : (
                        <>
                            {search.data.status.error !== null ? (
                                <div className="p-4">
                                    <InlineAlert
                                        tone="warn"
                                        title="Trace store"
                                    >
                                        {`Trace store error: ${search.data.status.error}. The result may be empty or incomplete; that is not the same as no matching trace.`}
                                    </InlineAlert>
                                </div>
                            ) : (
                                <DataTable
                                    caption="Matching traces"
                                    rows={search.data.traces}
                                    getRowId={(row) => row.traceId}
                                    columns={columns}
                                    pending={search.isFetching}
                                    onRowClick={(row) => {
                                        set({ traceId: row.traceId })
                                    }}
                                    empty={
                                        <EmptyState
                                            title="No traces in this range"
                                            hint="The store is reachable; widen the range or clear the filters."
                                        />
                                    }
                                />
                            )}
                            {search.data.truncated ? (
                                <p className="text-muted-foreground px-4 py-3 text-sm">
                                    The store answered exactly the limit, so
                                    older traces may exist. Narrow the range or
                                    filters.
                                </p>
                            ) : null}
                        </>
                    )}
                </Panel>
            )}

            {state.traceId === '' ? null : (
                <TraceWaterfall
                    key={state.traceId}
                    traceId={state.traceId}
                    onClose={() => {
                        set({ traceId: '' })
                    }}
                />
            )}
        </PageFrame>
    )
}
