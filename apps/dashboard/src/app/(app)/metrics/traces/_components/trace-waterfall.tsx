'use client'

import { useState } from 'react'

import type { TraceSpan } from '@deployer/bff-contracts'
import {
    Button,
    cn,
    EmptyState,
    InlineAlert,
    Panel,
    ReadError,
    Skeleton,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { isForbiddenError } from '@/lib/errors/http-errors'
import { useTraceDetail } from '@/domains/platform-metrics/hooks'
import { readErrorFacts } from '@/domains/platform-metrics/model'
import {
    formatDurationMs,
    traceLinks,
    traceRows,
} from '@/domains/platform-metrics/models/observability.model'
import { AppLink } from '@/lib/nav/app-link'

const STATUS = {
    ok: { tone: 'live', word: 'Ok' },
    error: { tone: 'fault', word: 'Error' },
    unset: { tone: 'idle', word: 'Unset' },
} as const

function spanTone(status: TraceSpan['status']) {
    return STATUS[status].tone
}

/**
 * One trace: a waterfall scaled to the trace's own start/end, with the selected
 * span's attributes below.
 *
 * A span bar is a button so the attributes are reachable by keyboard, not only
 * by pointer. Links come from `traceLinks`, which reads the span attributes; when
 * none of them name a target the panel says so instead of guessing a URL.
 */
export function TraceWaterfall({
    traceId,
    onClose,
}: {
    traceId: string
    onClose: () => void
}) {
    const query = useTraceDetail(traceId)
    const [selectedId, setSelectedId] = useState<string | null>(null)

    if (query.isError && isForbiddenError(query.error)) {
        return (
            <Panel title="Trace" padded>
                <EmptyState
                    title="You may not read this trace"
                    hint="The server refused this read. Reading a trace requires the analytics:read capability; retrying will not change it."
                />
            </Panel>
        )
    }
    if (query.isError) {
        return (
            <Panel title="Trace" padded>
                <ReadError
                    what="this trace"
                    onRetry={() => {
                        void query.refetch()
                    }}
                    {...readErrorFacts(query.error)}
                />
            </Panel>
        )
    }
    if (query.data === undefined) {
        return (
            <Panel title="Trace" padded>
                <Skeleton className="h-64 w-full" />
            </Panel>
        )
    }

    const detail = query.data
    // An HTTP error from the store (404, 500) arrives as an empty span list; say
    // that before the empty state, which would otherwise imply retention eviction.
    if (!detail.status.reachable || detail.status.error !== null) {
        return (
            <Panel title="Trace" padded>
                <InlineAlert tone="warn" title="Trace store">
                    {`Trace store error: ${detail.status.error ?? 'the store did not answer'}. This is not the same as a trace with no spans.`}
                </InlineAlert>
            </Panel>
        )
    }
    const firstSpan = detail.spans[0]
    if (firstSpan === undefined) {
        return (
            <Panel title="Trace" actions={<CloseButton onClose={onClose} />}>
                <EmptyState
                    title="No spans in this trace"
                    hint="The store answered but returned no spans; the trace may have been evicted by retention."
                />
            </Panel>
        )
    }

    const rows = traceRows(detail.spans)
    const byId = new Map(detail.spans.map((span) => [span.spanId, span]))
    const selected =
        (selectedId === null ? undefined : byId.get(selectedId)) ?? firstSpan
    const mergedAttributes = detail.spans.reduce<Record<string, string>>(
        (attributes, span) => ({ ...attributes, ...span.attributes }),
        {}
    )
    const links = traceLinks(mergedAttributes)
    const hasLinks =
        links.serviceHref !== undefined ||
        links.deploymentHref !== undefined ||
        links.requestsHref !== undefined ||
        links.alertsHref !== undefined

    return (
        <div className="space-y-4">
            <Panel
                title="Waterfall"
                meta={`${String(detail.spans.length)} spans · ${formatDurationMs(detail.durationMs ?? 0)}`}
                description={detail.services.join(', ')}
                actions={<CloseButton onClose={onClose} />}
                padded
            >
                {detail.startedAt === null ? null : (
                    <p className="text-muted-foreground mb-3 text-xs">
                        Started <Time value={detail.startedAt} />. Bars are
                        scaled to the trace's own window.
                    </p>
                )}
                <ol className="space-y-1">
                    {rows.map((row) => {
                        const span = byId.get(row.spanId)
                        if (span === undefined) return null
                        const isSelected = span.spanId === selected.spanId
                        return (
                            <li key={row.spanId}>
                                <button
                                    type="button"
                                    aria-pressed={isSelected}
                                    onClick={() => {
                                        setSelectedId(span.spanId)
                                    }}
                                    className={cn(
                                        'hover:bg-muted/60 w-full rounded-md px-2 py-2 text-left',
                                        isSelected && 'bg-muted'
                                    )}
                                >
                                    <span
                                        className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1"
                                        style={{
                                            paddingLeft: row.depth * 12,
                                        }}
                                    >
                                        <span className="min-w-0 truncate text-sm font-medium">
                                            {row.label}
                                        </span>
                                        <span className="text-muted-foreground truncate text-xs">
                                            {span.serviceName}
                                        </span>
                                        <span className="ml-auto flex items-center gap-2 text-xs tabular-nums">
                                            {formatDurationMs(span.durationMs)}
                                            <StatusMark
                                                tone={spanTone(row.status)}
                                                word={STATUS[row.status].word}
                                            />
                                        </span>
                                    </span>
                                    <span
                                        aria-hidden
                                        className="bg-muted relative mt-1 block h-2 overflow-hidden rounded-sm"
                                    >
                                        <span
                                            className={cn(
                                                'absolute inset-y-0 rounded-sm',
                                                row.status === 'error'
                                                    ? 'bg-fault'
                                                    : 'bg-live'
                                            )}
                                            style={{
                                                left: `${String(row.offsetRatio * 100)}%`,
                                                width: `${String(Math.max(row.widthRatio * 100, 0.75))}%`,
                                            }}
                                        />
                                    </span>
                                </button>
                            </li>
                        )
                    })}
                </ol>
            </Panel>

            <div className="grid items-start gap-4 lg:grid-cols-2">
                <Panel
                    title="Span attributes"
                    meta={selected.name}
                    description={`${selected.serviceName} · ${selected.kind}`}
                    padded
                >
                    {Object.keys(selected.attributes).length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            This span carries no attributes.
                        </p>
                    ) : (
                        <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                            {Object.entries(selected.attributes)
                                .sort(([left], [right]) =>
                                    left.localeCompare(right)
                                )
                                .map(([key, value]) => (
                                    <div key={key} className="contents">
                                        <dt className="text-muted-foreground font-mono text-xs break-all">
                                            {key}
                                        </dt>
                                        <dd className="break-all">{value}</dd>
                                    </div>
                                ))}
                        </dl>
                    )}
                </Panel>

                <Panel title="Links" padded>
                    {hasLinks ? (
                        <div className="flex flex-wrap gap-2">
                            {links.serviceHref === undefined ? null : (
                                <Button asChild variant="secondary" size="sm">
                                    <AppLink href={links.serviceHref}>
                                        Service logs
                                    </AppLink>
                                </Button>
                            )}
                            {links.deploymentHref === undefined ? null : (
                                <Button asChild variant="secondary" size="sm">
                                    <AppLink href={links.deploymentHref}>
                                        Release
                                    </AppLink>
                                </Button>
                            )}
                            {links.requestsHref === undefined ? null : (
                                <Button asChild variant="secondary" size="sm">
                                    <AppLink href={links.requestsHref}>
                                        Requests
                                    </AppLink>
                                </Button>
                            )}
                            {links.alertsHref === undefined ? null : (
                                <Button asChild variant="secondary" size="sm">
                                    <AppLink href={links.alertsHref}>
                                        Alert incident
                                    </AppLink>
                                </Button>
                            )}
                        </div>
                    ) : (
                        <p className="text-muted-foreground text-sm">
                            No linked service/request/incident attributes on
                            this trace.
                        </p>
                    )}
                    {links.requestsHref === undefined ? null : (
                        <p className="text-muted-foreground mt-2 text-xs">
                            The Requests screen has no per-id filter in the
                            address today, so this opens the access log rather
                            than selecting one row.
                        </p>
                    )}
                </Panel>
            </div>
        </div>
    )
}

function CloseButton({ onClose }: { onClose: () => void }) {
    return (
        <Button variant="quiet" size="sm" onClick={onClose}>
            Close
        </Button>
    )
}
