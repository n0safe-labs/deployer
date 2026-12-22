'use client'

import { useState } from 'react'

import type { TracesSearchQuery } from '@deployer/bff-contracts/modules/traces/traces'
import {
    Button,
    EmptyState,
    Panel,
    ReadError,
    Skeleton,
    StatusMark,
    TextInput,
} from '@deployer/ui/dashboard'

import { isForbiddenError } from '@/lib/errors/http-errors'
import { readErrorFacts } from '@/domains/platform-metrics/model'
import { AppLink } from '@/lib/nav/app-link'

import { tracesCopy } from '../copy'
import { useTraceDetail, useTracesSearch, useTracesStatus } from '../hooks'
import {
    defaultTraceSearchQuery,
    filterTraceAttributes,
    formatTraceDuration,
    hasTraceLinks,
    mergedSpanAttributes,
    spanKindLabel,
    spanStatusView,
    traceAttributeLinks,
    traceDetailMeta,
    traceDetailState,
    traceListState,
    traceServiceSearchHref,
    traceStoreView,
    traceSummaryMeta,
    traceWaterfallRows,
} from '../model'

/**
 * Persisted OTLP trace explorer panel (H08 feature 1).
 *
 * All copy comes from `copy.ts`. A missing/unavailable persisted store is
 * rendered as unavailable, never as an empty trace list. Search is disabled
 * when the store is unavailable or the status read failed.
 */
export function TraceExplorerPanel() {
    const [service, setService] = useState('')
    const [attributeKey, setAttributeKey] = useState('')
    const [attributeValue, setAttributeValue] = useState('')
    const [selectedTraceId, setSelectedTraceId] = useState<string | null>(null)
    const [selectedSpanId, setSelectedSpanId] = useState<string | null>(null)
    const [attributeFilter, setAttributeFilter] = useState('')

    const statusQuery = useTracesStatus()
    const statusRefused =
        statusQuery.isError && isForbiddenError(statusQuery.error)
    const statusFailed = statusQuery.isError && !statusRefused
    const storeAvailable =
        statusQuery.data?.available === true && !statusQuery.isError

    const storeView = statusRefused
        ? {
              tone: 'fault' as const,
              word: tracesCopy.storeRefused,
              hint: tracesCopy.storeRefusedHint,
          }
        : statusFailed
          ? {
                tone: 'fault' as const,
                word: tracesCopy.storeError,
                hint: tracesCopy.storeErrorHint,
            }
          : traceStoreView(statusQuery.data)

    const query: TracesSearchQuery = {
        ...defaultTraceSearchQuery,
        service: service.trim() === '' ? null : service.trim(),
        attributeKey: attributeKey.trim() === '' ? null : attributeKey.trim(),
        attributeValue:
            attributeKey.trim() === '' || attributeValue.trim() === ''
                ? null
                : attributeValue.trim(),
    }
    const searchQuery = useTracesSearch(storeAvailable ? query : null)
    const detailQuery = useTraceDetail(selectedTraceId)

    const list = traceListState({
        status: statusQuery.data,
        result: storeAvailable ? searchQuery.data : null,
        failed: storeAvailable && searchQuery.isError,
    })
    const detail = traceDetailState({
        detail: detailQuery.data,
        failed: detailQuery.isError,
    })

    const refresh = () => {
        void statusQuery.refetch()
        if (storeAvailable) void searchQuery.refetch()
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
    const links =
        detail.kind === 'ready'
            ? traceAttributeLinks(mergedSpanAttributes(detail.detail.spans))
            : null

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

            {statusRefused ? (
                <EmptyState
                    title={tracesCopy.storeRefusedTitle}
                    hint={tracesCopy.storeRefusedHint}
                />
            ) : statusFailed ? (
                <ReadError
                    what={tracesCopy.where.status}
                    onRetry={refresh}
                    {...readErrorFacts(statusQuery.error)}
                />
            ) : null}

            <Panel title={tracesCopy.searchTitle} padded>
                <div className="grid gap-3 sm:grid-cols-3">
                    <TextInput
                        value={service}
                        disabled={!storeAvailable}
                        onChange={(event) => {
                            setService(event.target.value)
                        }}
                        aria-label={tracesCopy.serviceFilterLabel}
                        placeholder={tracesCopy.serviceFilterPlaceholder}
                    />
                    <TextInput
                        value={attributeKey}
                        disabled={!storeAvailable}
                        onChange={(event) => {
                            setAttributeKey(event.target.value)
                        }}
                        aria-label={tracesCopy.attributeKeyFilterLabel}
                        placeholder={tracesCopy.attributeKeyFilterPlaceholder}
                    />
                    <TextInput
                        value={attributeValue}
                        disabled={!storeAvailable}
                        onChange={(event) => {
                            setAttributeValue(event.target.value)
                        }}
                        aria-label={tracesCopy.attributeValueFilterLabel}
                        placeholder={tracesCopy.attributeValueFilterPlaceholder}
                    />
                </div>
                <div className="mt-3">
                    <Button
                        variant="quiet"
                        onClick={clear}
                        disabled={!storeAvailable}
                    >
                        {tracesCopy.clearFilters}
                    </Button>
                </div>
                <div className="mt-4">
                    {statusRefused || statusFailed ? null : list.kind ===
                      'loading' ? (
                        <Skeleton className="h-32 w-full" />
                    ) : null}
                    {list.kind === 'store_unavailable' ? (
                        <EmptyState
                            title={tracesCopy.storeUnavailableTitle}
                            hint={list.message}
                        />
                    ) : null}
                    {statusRefused || statusFailed ? null : list.kind ===
                      'error' ? (
                        searchQuery.isError &&
                        isForbiddenError(searchQuery.error) ? (
                            <EmptyState
                                title={tracesCopy.readForbiddenTitle}
                                hint={tracesCopy.readForbiddenHint}
                            />
                        ) : (
                            <ReadError
                                what={tracesCopy.where.list}
                                onRetry={refresh}
                                {...readErrorFacts(searchQuery.error)}
                            />
                        )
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
                                    <li
                                        key={trace.traceId}
                                        className="hover:bg-muted flex w-full flex-wrap items-center justify-between gap-2 rounded-md px-2 py-1.5"
                                    >
                                        <button
                                            type="button"
                                            className="min-w-0 text-left"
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
                                            <span className="block truncate font-medium">
                                                {trace.rootName}
                                            </span>
                                            <span className="text-muted-foreground block truncate font-mono text-xs">
                                                {trace.traceId}
                                            </span>
                                        </button>
                                        <span className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
                                            <AppLink
                                                href={traceServiceSearchHref(
                                                    trace.rootServiceName
                                                )}
                                            >
                                                {trace.rootServiceName}
                                            </AppLink>
                                            <span className="tabular-nums">
                                                {formatTraceDuration(
                                                    trace.durationMs
                                                )}
                                            </span>
                                            <span className="tabular-nums">
                                                {traceSummaryMeta(trace)}
                                            </span>
                                        </span>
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
                    detailQuery.isError &&
                    isForbiddenError(detailQuery.error) ? (
                        <EmptyState
                            title={tracesCopy.readForbiddenTitle}
                            hint={tracesCopy.readForbiddenHint}
                        />
                    ) : (
                        <ReadError
                            what={tracesCopy.where.detail}
                            onRetry={() => {
                                void detailQuery.refetch()
                            }}
                            {...readErrorFacts(detailQuery.error)}
                        />
                    )
                ) : null}
                {selectedTraceId !== null && detail.kind === 'not_found' ? (
                    <EmptyState
                        title={tracesCopy.detailNotFoundTitle}
                        hint={detail.message}
                    />
                ) : null}
                {selectedTraceId !== null && detail.kind === 'ready' ? (
                    <div className="space-y-4">
                        <p className="text-muted-foreground flex flex-wrap items-center gap-2 text-sm">
                            <span>{traceDetailMeta(detail.detail)}</span>
                            {detail.detail.services.length === 0 ? null : (
                                <>
                                    <span>{tracesCopy.metaSeparator}</span>
                                    <span className="flex flex-wrap items-center gap-2">
                                        {detail.detail.services.map(
                                            (service, index) => (
                                                <span
                                                    key={`${service}-${String(index)}`}
                                                    className="inline-flex items-center gap-2"
                                                >
                                                    {index === 0 ? null : (
                                                        <span>
                                                            {
                                                                tracesCopy.listSeparator
                                                            }
                                                        </span>
                                                    )}
                                                    <AppLink
                                                        href={traceServiceSearchHref(
                                                            service
                                                        )}
                                                    >
                                                        {service}
                                                    </AppLink>
                                                </span>
                                            )
                                        )}
                                    </span>
                                </>
                            )}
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
                                {tracesCopy.linksTitle}
                            </h3>
                            {links !== null && hasTraceLinks(links) ? (
                                <div className="space-y-2">
                                    <div className="flex flex-wrap gap-2">
                                        {links.serviceHref ===
                                        undefined ? null : (
                                            <Button
                                                asChild
                                                variant="secondary"
                                                size="sm"
                                            >
                                                <AppLink
                                                    href={links.serviceHref}
                                                >
                                                    {tracesCopy.linksService}
                                                </AppLink>
                                            </Button>
                                        )}
                                        {links.deploymentHref ===
                                        undefined ? null : (
                                            <Button
                                                asChild
                                                variant="secondary"
                                                size="sm"
                                            >
                                                <AppLink
                                                    href={links.deploymentHref}
                                                >
                                                    {tracesCopy.linksDeployment}
                                                </AppLink>
                                            </Button>
                                        )}
                                        {links.requestsHref ===
                                        undefined ? null : (
                                            <Button
                                                asChild
                                                variant="secondary"
                                                size="sm"
                                            >
                                                <AppLink
                                                    href={links.requestsHref}
                                                >
                                                    {tracesCopy.linksRequests}
                                                </AppLink>
                                            </Button>
                                        )}
                                        {links.alertsHref ===
                                        undefined ? null : (
                                            <Button
                                                asChild
                                                variant="secondary"
                                                size="sm"
                                            >
                                                <AppLink
                                                    href={links.alertsHref}
                                                >
                                                    {tracesCopy.linksAlerts}
                                                </AppLink>
                                            </Button>
                                        )}
                                    </div>
                                    {links.requestsHref === undefined ? null : (
                                        <p className="text-muted-foreground text-xs">
                                            {tracesCopy.linksRequestsNote}
                                        </p>
                                    )}
                                </div>
                            ) : (
                                <p className="text-muted-foreground text-sm">
                                    {tracesCopy.linksEmpty}
                                </p>
                            )}
                        </section>
                        <section>
                            <h3 className="mb-2 text-sm font-medium">
                                {tracesCopy.attributesTitle}
                            </h3>
                            {selectedSpan === undefined ? null : (
                                <p className="text-muted-foreground mb-2 flex flex-wrap items-center gap-2 text-xs">
                                    <span>{selectedSpan.name}</span>
                                    <span>{tracesCopy.spanServiceLabel}</span>
                                    <AppLink
                                        href={traceServiceSearchHref(
                                            selectedSpan.serviceName
                                        )}
                                    >
                                        {selectedSpan.serviceName}
                                    </AppLink>
                                </p>
                            )}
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
