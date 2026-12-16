'use client'

import { RefreshCw } from 'lucide-react'
import { useState } from 'react'

import {
    Button,
    InlineAlert,
    Panel,
    ReadError,
    Skeleton,
    StatusMark,
    TextInput,
    Time,
} from '@deployer/ui/dashboard'

import { isForbiddenError } from '@/lib/errors/http-errors'

import { useServiceMetricHistory, useServiceTraceQuery } from '../hooks'
import { metricHistoryStatusWords, traceResultView } from '../model'

/**
 * Service-scoped metric history from the runtime's persisted service samples
 * and rollups. An empty range renders `No data`, never a zero series.
 */
function ServiceMetricHistoryPanel({
    serviceId,
    range,
}: {
    serviceId: string
    range: { from: string; to: string }
}) {
    const query = useServiceMetricHistory({
        serviceId,
        query: {
            from: new Date(range.from),
            to: new Date(range.to),
            stepSeconds: 300,
        },
    })
    return (
        <Panel
            title="Service metric history"
            description="Persisted per-service samples and rollups for the same window. A missing bucket is unknown, not zero."
            padded
        >
            {query.isError && isForbiddenError(query.error) ? (
                <InlineAlert tone="warn" title="Not permitted">
                    You may not read this service’s metric history.
                </InlineAlert>
            ) : query.isError ? (
                <ReadError
                    what="the service metric history"
                    onRetry={() => {
                        void query.refetch()
                    }}
                />
            ) : query.data === undefined ? (
                <Skeleton className="h-32 w-full" />
            ) : (
                <div className="space-y-3">
                    {(() => {
                        const words = metricHistoryStatusWords(query.data)
                        return (
                            <p className="flex flex-wrap items-center gap-2 text-sm">
                                <StatusMark
                                    tone={words.tone}
                                    word={words.word}
                                />
                                <span className="text-muted-foreground">
                                    {words.detail}
                                </span>
                            </p>
                        )
                    })()}
                    {query.data.notChecked.length > 0 ? (
                        <InlineAlert tone="warn" title="Not checked">
                            {query.data.notChecked.join(', ')}
                        </InlineAlert>
                    ) : null}
                    {query.data.denied.length > 0 ? (
                        <InlineAlert tone="warn" title="Denied">
                            {query.data.denied.join(', ')}
                        </InlineAlert>
                    ) : null}
                    {query.data.buckets.length > 0 ? (
                        <ul className="divide-border divide-y text-sm">
                            {query.data.buckets.map((bucket) => (
                                <li
                                    key={bucket.at}
                                    className="flex flex-wrap items-center justify-between gap-2 py-2"
                                >
                                    <Time value={bucket.at} />
                                    <span className="tabular-nums">
                                        avg {String(bucket.avg)} · min{' '}
                                        {String(bucket.min)} · max{' '}
                                        {String(bucket.max)} ·{' '}
                                        {String(bucket.samples)} samples
                                    </span>
                                </li>
                            ))}
                        </ul>
                    ) : null}
                    {query.data.retentionFrom === null ? null : (
                        <p className="text-muted-foreground text-xs">
                            Retention starts{' '}
                            <Time value={query.data.retentionFrom} />.
                        </p>
                    )}
                </div>
            )}
        </Panel>
    )
}

/**
 * Service-scoped trace query; unconfigured/unavailable are explicit states
 * naming `OBSERVABILITY_TRACE_QUERY_URL` and the manual path.
 */
function ServiceTracePanel({
    serviceId,
    range,
}: {
    serviceId: string
    range: { from: string; to: string }
}) {
    const query = useServiceTraceQuery({
        serviceId,
        query: {
            from: new Date(range.from),
            to: new Date(range.to),
            limit: 50,
        },
    })
    return (
        <Panel
            title="Service traces"
            description="Bounded Tempo trace query for this service. No trace store means a typed unconfigured state, never fabricated spans."
            padded
        >
            {query.isError && isForbiddenError(query.error) ? (
                <InlineAlert tone="warn" title="Not permitted">
                    You may not read this service’s traces.
                </InlineAlert>
            ) : query.isError ? (
                <ReadError
                    what="the service traces"
                    onRetry={() => {
                        void query.refetch()
                    }}
                />
            ) : query.data === undefined ? (
                <Skeleton className="h-32 w-full" />
            ) : (
                (() => {
                    const view = traceResultView(query.data)
                    return (
                        <div className="space-y-3">
                            <p className="flex flex-wrap items-center gap-2 text-sm">
                                <StatusMark tone={view.tone} word={view.word} />
                                <span className="text-muted-foreground">
                                    {view.detail}
                                </span>
                            </p>
                            {view.manualPath === null ? null : (
                                <InlineAlert tone="info" title="Manual path">
                                    {view.manualPath}
                                </InlineAlert>
                            )}
                            {view.rows.length > 0 ? (
                                <ul className="divide-border divide-y text-sm">
                                    {view.rows.map((row) => (
                                        <li
                                            key={row.traceId}
                                            className="flex flex-wrap items-center justify-between gap-2 py-2"
                                        >
                                            <span className="min-w-0 truncate font-medium">
                                                {row.rootName}
                                            </span>
                                            <span className="text-muted-foreground text-xs">
                                                {row.rootServiceName} ·{' '}
                                                {row.spanCount} spans ·{' '}
                                                {String(row.durationMs)} ms
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                            ) : null}
                        </div>
                    )
                })()
            )}
        </Panel>
    )
}

/** G09 metrics-page panel pair: enter a service id and read history + traces. */
export function MetricsObservabilityCompletionPanel() {
    const [serviceId, setServiceId] = useState('')
    const [anchor, setAnchor] = useState(() => Date.now())
    const committed = serviceId.trim()
    const range = {
        from: new Date(anchor - 3_600_000).toISOString(),
        to: new Date(anchor).toISOString(),
    }
    return (
        <Panel
            title="Service observability history & traces"
            description="Read one service’s persisted metric history and configured trace query. Enter a service id; no ranges are fabricated when empty."
            padded
            actions={
                <Button
                    variant="quiet"
                    size="sm"
                    onClick={() => {
                        setAnchor(Date.now())
                    }}
                >
                    <RefreshCw aria-hidden />
                    Refresh
                </Button>
            }
        >
            <div className="space-y-4">
                <div className="flex flex-wrap items-end gap-2">
                    <label className="flex flex-col gap-1 text-sm">
                        <span className="text-muted-foreground">
                            Service id
                        </span>
                        <TextInput
                            value={serviceId}
                            onChange={(event) => {
                                setServiceId(event.target.value)
                            }}
                            placeholder="service uuid"
                            autoComplete="off"
                            mono
                        />
                    </label>
                </div>
                {committed === '' ? (
                    <p className="text-muted-foreground text-sm">
                        Enter a service id to read its persisted metric history
                        and trace query state.
                    </p>
                ) : (
                    <div className="grid gap-4 lg:grid-cols-2">
                        <ServiceMetricHistoryPanel
                            serviceId={committed}
                            range={range}
                        />
                        <ServiceTracePanel
                            serviceId={committed}
                            range={range}
                        />
                    </div>
                )}
            </div>
        </Panel>
    )
}
