'use client'

import { useState } from 'react'

import {
    Button,
    EmptyState,
    Panel,
    ReadError,
    Skeleton,
    StatusMark,
    TextInput,
} from '@deployer/ui/dashboard'

import type { TracesSearchQuery } from '@deployer/bff-contracts/modules/traces/traces'

import { tracesCopy } from '../copy'
import { useTraceDetail, useTracesSearch, useTracesStatus } from '../hooks'
import {
    defaultTraceSearchQuery,
    filterTraceAttributes,
    formatTraceDuration,
    spanKindLabel,
    spanStatusView,
    traceDetailState,
    traceDetailMeta,
    traceListState,
    traceStoreView,
    traceSummaryMeta,
    traceWaterfallRows,
} from '../model'

/**
 * Persisted OTLP trace explorer panel (H08 feature 1).
 *
 * All copy comes from `copy.ts`. A missing/unavailable persisted store is
 * rendered as unavailable, never as an empty trace list.
 */
export function TraceExplorerPanel() {
    const [service, setService] = useState('')
    const [attributeKey, setAttributeKey] = useState('')
    const [attributeValue, setAttributeValue] = useState('')
    const [selectedTraceId, setSelectedTraceId] = useState<string | null>(null)
    const [selectedSpanId, setSelectedSpanId] = useState<string | null>(null)
    const [attributeFilter, setAttributeFilter] = useState('')

    const statusQuery = useTracesStatus()
    const query: TracesSearchQuery = {
        ...defaultTraceSearchQuery,
        service: service.trim() === '' ? null : service.trim(),
        attributeKey: attributeKey.trim() === '' ? null : attributeKey.trim(),
        attributeValue:
            attributeKey.trim() === '' || attributeValue.trim() === ''
                ? null
                : attributeValue.trim(),
    }
    const searchQuery = useTracesSearch(query)
    const detailQuery = useTraceDetail(selectedTraceId)

    const storeView = traceStoreView(statusQuery.data)
    const list = traceListState({
        status: statusQuery.data,
        result: searchQuery.data,
        failed: searchQuery.isError,
    })
    const detail = traceDetailState({
        detail: detailQuery.data,
        failed: detailQuery.isError,
    })

    const refresh = () => {
        void statusQuery.refetch()
        void searchQuery.refetch()
        if (selectedTraceId !== null) void detailQuery.refetch()
    }
    const clear = () => {
        setService('')
        setAttributeKey('')
        setAttributeValue('')
    }

    const selectedSpan =
        detail.kind === 'ready'
            ? (detail.detail.spans.find(
                  (span) => span.spanId === selectedSpanId
              ) ?? detail.detail.spans[0])
            : undefined
    const attributes =
        selectedSpan === undefined
            ? []
            : filterTraceAttributes(selectedSpan.attributes, {
                  key: attributeFilter,
              })

    return (
        <div className="space-y-4">
            <Panel
                title={tracesCopy.panelTitle}
                description={tracesCopy.panelDescription}
                meta={
                    <StatusMark tone={storeView.tone} word={storeView.word} />
                }
                actions={
                    <Button
                        variant="secondary"
                        onClick={refresh}
                        loading={
                            statusQuery.isFetching || searchQuery.isFetching
                        }
                    >
                        {tracesCopy.refresh}
                    </Button>
                }
                padded
            >
                <p className="text-muted-foreground text-sm">
                    {storeView.hint}
                </p>
            </Panel>

            <Panel title={tracesCopy.searchTitle} padded>
                <div className="grid gap-3 sm:grid-cols-3">
                    <TextInput
                        value={service}
                        onChange={(event) => {
                            setService(event.target.value)
                        }}
                        aria-label={tracesCopy.serviceFilterLabel}
                        placeholder={tracesCopy.serviceFilterPlaceholder}
                    />
                    <TextInput
                        value={attributeKey}
                        onChange={(event) => {
                            setAttributeKey(event.target.value)
                        }}
                        aria-label={tracesCopy.attributeKeyFilterLabel}
                        placeholder={tracesCopy.attributeKeyFilterPlaceholder}
                    />
                    <TextInput
                        value={attributeValue}
                        onChange={(event) => {
                            setAttributeValue(event.target.value)
                        }}
                        aria-label={tracesCopy.attributeValueFilterLabel}
                        placeholder={tracesCopy.attributeValueFilterPlaceholder}
                    />
                </div>
                <div className="mt-3">
                    <Button variant="quiet" onClick={clear}>
                        {tracesCopy.clearFilters}
                    </Button>
                </div>
                <div className="mt-4">
                    {list.kind === 'loading' ? (
                        <Skeleton className="h-32 w-full" />
                    ) : null}
                    {list.kind === 'store_unavailable' ? (
                        <EmptyState
                            title={tracesCopy.storeUnavailableTitle}
                            hint={list.message}
                        />
                    ) : null}
                    {list.kind === 'error' ? (
                        <ReadError
                            what={tracesCopy.readWhat}
                            onRetry={refresh}
                        />
                    ) : null}
                    {list.kind === 'empty' ? (
                        <EmptyState
                            title={tracesCopy.listEmptyTitle}
                            hint={list.message}
                        />
                    ) : null}
                    {list.kind === 'ready' ? (
                        <div>
                            <p className="text-muted-foreground mb-2 text-sm">
                                {tracesCopy.searchResultMeta(
                                    list.traces.length,
                                    list.truncated
                                )}
                            </p>
                            <ol className="space-y-1">
                                {list.traces.map((trace) => (
                                    <li key={trace.traceId}>
                                        <button
                                            type="button"
                                            className="hover:bg-muted flex w-full flex-wrap items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left"
                                            aria-pressed={
                                                trace.traceId ===
                                                selectedTraceId
                                            }
                                            onClick={() => {
                                                setSelectedTraceId(
                                                    trace.traceId
                                                )
                                                setSelectedSpanId(null)
                                                setAttributeFilter('')
                                            }}
                                        >
                                            <span className="min-w-0">
                                                <span className="block truncate font-medium">
                                                    {trace.rootName}
                                                </span>
                                                <span className="text-muted-foreground block truncate font-mono text-xs">
                                                    {trace.traceId}
                                                </span>
                                            </span>
                                            <span className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
                                                <span>
                                                    {trace.rootServiceName}
                                                </span>
                                                <span className="tabular-nums">
                                                    {formatTraceDuration(
                                                        trace.durationMs
                                                    )}
                                                </span>
                                                <span className="tabular-nums">
                                                    {traceSummaryMeta(trace)}
                                                </span>
                                            </span>
                                        </button>
                                    </li>
                                ))}
                            </ol>
                        </div>
                    ) : null}
                </div>
            </Panel>

            <Panel title={tracesCopy.detailTitle} padded>
                {selectedTraceId === null ? (
                    <EmptyState
                        title={tracesCopy.detailSelectTraceTitle}
                        hint={tracesCopy.detailSelectTraceHint}
                    />
                ) : null}
                {selectedTraceId !== null && detail.kind === 'loading' ? (
                    <Skeleton className="h-40 w-full" />
                ) : null}
                {selectedTraceId !== null &&
                detail.kind === 'store_unavailable' ? (
                    <EmptyState
                        title={tracesCopy.storeUnavailableTitle}
                        hint={detail.message}
                    />
                ) : null}
                {selectedTraceId !== null && detail.kind === 'error' ? (
                    <ReadError
                        what={tracesCopy.readWhat}
                        onRetry={() => {
                            void detailQuery.refetch()
                        }}
                    />
                ) : null}
                {selectedTraceId !== null && detail.kind === 'not_found' ? (
                    <EmptyState
                        title={tracesCopy.detailNotFoundTitle}
                        hint={detail.message}
                    />
                ) : null}
                {selectedTraceId !== null && detail.kind === 'ready' ? (
                    <div className="space-y-4">
                        <p className="text-muted-foreground text-sm">
                            {traceDetailMeta(detail.detail)}
                            {detail.detail.services.length === 0
                                ? null
                                : ` · ${tracesCopy.servicesLine(detail.detail.services)}`}
                        </p>
                        <section>
                            <h3 className="mb-2 text-sm font-medium">
                                {tracesCopy.waterfallTitle}
                            </h3>
                            <ol className="space-y-1">
                                {traceWaterfallRows(detail.detail.spans).map(
                                    (row) => {
                                        const span = detail.detail.spans.find(
                                            (candidate) =>
                                                candidate.spanId === row.spanId
                                        )
                                        if (span === undefined) return null
                                        const statusView = spanStatusView(
                                            span.status
                                        )
                                        const selected =
                                            selectedSpan?.spanId === span.spanId
                                        return (
                                            <li
                                                key={row.spanId}
                                                style={{
                                                    paddingLeft: `${String(row.depth * 16)}px`,
                                                }}
                                            >
                                                <button
                                                    type="button"
                                                    className="hover:bg-muted flex w-full flex-wrap items-center justify-between gap-2 rounded-md px-2 py-1 text-left"
                                                    aria-pressed={selected}
                                                    onClick={() => {
                                                        setSelectedSpanId(
                                                            span.spanId
                                                        )
                                                    }}
                                                >
                                                    <span className="min-w-0">
                                                        <span className="block truncate text-sm font-medium">
                                                            {span.name}
                                                        </span>
                                                        <span className="text-muted-foreground block truncate text-xs">
                                                            {span.serviceName} ·{' '}
                                                            {spanKindLabel(
                                                                span.kind
                                                            )}
                                                        </span>
                                                    </span>
                                                    <span className="flex items-center gap-2 text-xs">
                                                        <span className="tabular-nums">
                                                            {formatTraceDuration(
                                                                span.durationMs
                                                            )}
                                                        </span>
                                                        <StatusMark
                                                            tone={
                                                                statusView.tone
                                                            }
                                                            word={
                                                                statusView.word
                                                            }
                                                        />
                                                    </span>
                                                </button>
                                                <div className="bg-muted/40 mt-1 h-1.5 overflow-hidden rounded-full">
                                                    <div
                                                        className="bg-primary h-full rounded-full"
                                                        style={{
                                                            marginLeft: `${String(row.offsetRatio * 100)}%`,
                                                            width: `${String(row.widthRatio * 100)}%`,
                                                        }}
                                                    />
                                                </div>
                                            </li>
                                        )
                                    }
                                )}
                            </ol>
                        </section>
                        <section>
                            <h3 className="mb-2 text-sm font-medium">
                                {tracesCopy.attributesTitle}
                            </h3>
                            <TextInput
                                value={attributeFilter}
                                onChange={(event) => {
                                    setAttributeFilter(event.target.value)
                                }}
                                aria-label={tracesCopy.attributesFilterLabel}
                                placeholder={
                                    tracesCopy.attributesFilterPlaceholder
                                }
                                className="mb-2"
                            />
                            {attributes.length === 0 ? (
                                <p className="text-muted-foreground text-sm">
                                    {tracesCopy.attributesEmpty}
                                </p>
                            ) : (
                                <dl className="space-y-1 text-xs">
                                    {attributes.map((entry) => (
                                        <div
                                            key={entry.key}
                                            className="flex flex-wrap gap-2"
                                        >
                                            <dt className="font-mono font-medium">
                                                {entry.key}
                                            </dt>
                                            <dd className="text-muted-foreground font-mono break-all">
                                                {entry.value}
                                            </dd>
                                        </div>
                                    ))}
                                </dl>
                            )}
                        </section>
                    </div>
                ) : null}
            </Panel>
        </div>
    )
}
