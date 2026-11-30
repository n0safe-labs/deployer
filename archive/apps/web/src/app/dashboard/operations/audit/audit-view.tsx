'use client'

import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query'
import { ChevronDown, ChevronRight, Download, History } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import type { AuthAuditEventRow } from '@deployer/identity-contracts'

import { EmptyState } from '@/components/dashboard/EmptyState'
import { PageFrame } from '@/components/dashboard/PageFrame'
import { StaleMarker } from '@/components/dashboard/PageStates'
import { useNow } from '@/components/dashboard/use-now'
import {
    DataTableShell,
    type DataTableColumn,
} from '@/components/data-table/DataTableShell'
import { useAuditExport } from '@/domains/audit/hooks'
import { redactDetail } from '@/domains/audit/redact'
import { auditSentence } from '@/domains/audit/sentence'
import { useCan } from '@/lib/access/permissions'
import { downloadText, exportFilename, withCsvHeader } from '@/lib/export'
import { formatNumber } from '@/lib/format'
import { formatTime } from '@/lib/format/date'
import { formatAbsolute, formatRelative } from '@/lib/format/time'
import { notify } from '@/lib/notify'
import { getErrorMessage } from '@/lib/orpc/typed-errors'
import { relativeInstant, resolveView, useListQuery } from '@/lib/query'
import { AuthDashboardOperations } from '@/routes'

import { AuditActorCell } from './_components/audit-actor-cell'
import {
    AuditToolbar,
    type AuditToolbarDraft,
} from './_components/audit-toolbar'
import { ResourceHistoryDialog } from './_components/resource-history-dialog'
import { auditActor, auditActorLabel } from './_utils/audit-actor'
import { auditFilters } from './_utils/audit-filter'
import {
    AUDIT_EXPORT_CAP,
    AUDIT_FRAME_DESCRIPTION,
    AUDIT_VIEWS,
    auditInfiniteOptions,
    auditListQuerySchema,
} from './_utils/audit-query'


/** Debounce for the four text facets: one request per pause, not per keystroke. */
const TEXT_DEBOUNCE_MS = 300

type AuditRow = AuthAuditEventRow

/** The four text fields, compared so a stale local edit cannot win over the URL. */
function sameDraft(a: AuditToolbarDraft, b: AuditToolbarDraft): boolean {
    return (
        a.q === b.q &&
        a.action === b.action &&
        a.actorId === b.actorId &&
        a.targetId === b.targetId
    )
}

/**
 * Operations → Audit log.
 *
 * A ledger, not a queue: newest first, one window line, no severity, read or
 * snooze control. Every filter and the open History target live in the URL, so
 * reload, Back and a shared link restore the same view (wave-4 03 D1/D2/D14).
 * `audit:read` is the same capability the API checks, and the header paints
 * before a denial (D2).
 */
function OperationsAuditPage() {
    const canRead = useCan('audit:read')
    const canExport = useCan('audit:export')
    const at = useNow()
    const { params: urlParams, set, clearFilters } = useListQuery(
        auditListQuerySchema,
        {
            mode: 'ledger',
        }
    )
    // A saved view is a named filter map resolved against this ledger's schema,
    // read-only: the URL keeps the slug (F2). A relative window is materialised
    // here, once per slug change, so the API gets an instant and the link stays
    // shareable.
    const view = useMemo(
        () => resolveView(AUDIT_VIEWS, urlParams.view, auditListQuerySchema),
        [urlParams.view]
    )
    const params = useMemo(() => {
        if (view === null) return urlParams
        const from = view.params.from
        return {
            ...urlParams,
            ...view.params,
            ...(typeof from === 'string' && from !== ''
                ? { from: relativeInstant(from, at) ?? from }
                : {}),
        }
    }, [urlParams, view, at])
    // The filter fields leave the preset; sort, page and the row History target
    // do not, so opening a row's history keeps the view it was opened from.
    // Clearing the view is a filter edit in the hook, not a push.
    const setFilters = useCallback(
        (patch: Partial<typeof urlParams>) => {
            const keepsView = Object.keys(patch).every(
                (key) => key === 'sort' || key === 'page' || key === 'history'
            )
            set(
                keepsView || 'view' in patch ? patch : { ...patch, view: '' }
            )
        },
        [set]
    )
    // Expanded rows show the redacted evidence; the history view is `?history=`.
    const [expanded, setExpanded] = useState<ReadonlySet<number>>(new Set())

    const urlDraft = useMemo<AuditToolbarDraft>(
        () => ({
            q: params.q,
            action: params.action,
            actorId: params.actorId,
            targetId: params.targetId,
        }),
        [params.q, params.action, params.actorId, params.targetId]
    )
    // The URL is the store. A typed value is kept only while the URL it was based
    // on is still current, so Back and a quick filter reset the fields without an
    // effect that copies URL → state.
    const [typed, setTyped] = useState<{
        value: AuditToolbarDraft
        basedOn: AuditToolbarDraft
    }>(() => ({ value: urlDraft, basedOn: urlDraft }))
    const draft = sameDraft(typed.basedOn, urlDraft) ? typed.value : urlDraft

    const filters = useMemo(
        () =>
            auditFilters({
                q: params.q,
                action: params.action,
                actorId: params.actorId,
                targetId: params.targetId,
                from: params.from,
                to: params.to,
            }),
        [
            params.q,
            params.action,
            params.actorId,
            params.targetId,
            params.from,
            params.to,
        ]
    )

    const query = useInfiniteQuery({
        ...auditInfiniteOptions(filters),
        enabled: canRead,
        // A filter change dims the rows it already has instead of repainting a
        // skeleton over data the operator is reading (wave-4 26).
        placeholderData: keepPreviousData,
    })
    const exportAudit = useAuditExport()

    const rows = useMemo(
        () => (query.data?.pages ?? []).flatMap((page) => page.data),
        [query.data]
    )
    // The audit contract pages by cursor and reports only whether more exist; the
    // loaded rows are the honest count this screen can state.
    const hasMore = query.data?.pages.at(-1)?.meta.hasMore === true

    // One 300 ms write for the four text facets: one request per pause, not per
    // keystroke. No state is written here — the URL setter is the external system.
    useEffect(() => {
        const changed =
            draft.q !== params.q ||
            draft.action !== params.action ||
            draft.actorId !== params.actorId ||
            draft.targetId !== params.targetId
        if (!changed) return
        const id = window.setTimeout(() => {
            setFilters({
                q: draft.q,
                action: draft.action,
                actorId: draft.actorId,
                targetId: draft.targetId,
            })
        }, TEXT_DEBOUNCE_MS)
        return () => {
            window.clearTimeout(id)
        }
    }, [
        draft,
        params.q,
        params.action,
        params.actorId,
        params.targetId,
        setFilters,
    ])

    const filtersActive =
        params.q !== '' ||
        params.action !== '' ||
        params.actorId !== '' ||
        params.targetId !== '' ||
        params.from !== '' ||
        params.to !== ''

    const download = async () => {
        try {
            const result = await exportAudit.mutateAsync({
                query: { ...filters, limit: AUDIT_EXPORT_CAP },
            })
            const generated = new Date()
            const csv = withCsvHeader(result.csv, {
                route: 'operations/audit',
                filters: {
                    q: params.q,
                    action: params.action,
                    actorId: params.actorId,
                    targetId: params.targetId,
                    from: params.from,
                    to: params.to,
                },
                rows: result.rows,
                cap: AUDIT_EXPORT_CAP,
                capReached: result.truncated,
                generated,
                notes: result.truncated
                    ? [
                          'the export cap applied; narrow the filters for the rest',
                      ]
                    : undefined,
            })
            downloadText(
                csv,
                exportFilename('audit', {
                    filters: {
                        action: params.action,
                        actorId: params.actorId,
                        targetId: params.targetId,
                        from: params.from,
                        to: params.to,
                    },
                    generated,
                }),
                'text/csv;charset=utf-8'
            )
            notify.done(
                `Exported ${formatNumber(result.rows)} rows`,
                result.truncated
                    ? `The ${formatNumber(AUDIT_EXPORT_CAP)}-row cap applied. Narrow the filters for the rest.`
                    : filtersActive
                      ? 'The filters above are named in the file header.'
                      : 'No filters were applied.'
            )
        } catch (error) {
            notify.failed(
                'Could not export the audit log',
                getErrorMessage(error)
            )
        }
    }

    const toggleExpanded = (id: number) => {
        setExpanded((current) => {
            const next = new Set(current)
            if (next.has(id)) next.delete(id)
            else next.add(id)
            return next
        })
    }

    const relativeTitle = (date: Date) =>
        at === 0
            ? formatAbsolute(date)
            : `${formatRelative(date, at)} · ${formatAbsolute(date)}`

    const columns: DataTableColumn<AuditRow>[] = [
        /*
         * The action is the first column so the card projection below `md` reads
         * as one sentence with the time beside it (wave-4/39 §3.3 family B); the
         * desktop order follows the same array, and an audit line leads with what
         * happened rather than when.
         */
        {
            id: 'what',
            header: 'What happened',
            priority: 1,
            cell: (row) => (
                <>
                    <p className="text-sm">
                        {auditSentence({
                            action: row.action,
                            targetId: row.targetId,
                            actor: auditActorLabel(auditActor(row)),
                        })}
                    </p>
                    <p className="text-muted-foreground font-mono text-xs">
                        {row.action}
                    </p>
                </>
            ),
        },
        {
            id: 'when',
            header: 'When',
            nowrap: true,
            priority: 2,
            cell: (row) => (
                <time
                    dateTime={row.createdAt.toISOString()}
                    title={relativeTitle(row.createdAt)}
                    className="font-mono text-xs whitespace-nowrap"
                >
                    {formatTime(row.createdAt)}
                </time>
            ),
        },
        {
            id: 'actor',
            header: 'Actor',
            priority: 3,
            cell: (row) => (
                <AuditActorCell
                    actor={auditActor(row)}
                    onFilter={(actorId) => {
                        setFilters({ actorId })
                    }}
                />
            ),
        },
        {
            id: 'target',
            header: 'Target',
            priority: 4,
            cell: (row) => {
                const targetId = row.targetId
                if (targetId === null) {
                    return <span className="text-muted-foreground">—</span>
                }
                return (
                    <button
                        type="button"
                        title={targetId}
                        className="focus-visible:ring-ring/60 rounded-sm font-mono text-xs underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:outline-none"
                        onClick={() => {
                            setFilters({ targetId })
                        }}
                    >
                        {targetId.length > 12
                            ? `${targetId.slice(0, 8)}…`
                            : targetId}
                    </button>
                )
            },
        },
        {
            id: 'source',
            header: 'Source',
            priority: 5,
            nowrap: true,
            cell: (row) => (
                <span className="text-muted-foreground font-mono text-xs">
                    {row.ip ?? '—'}
                </span>
            ),
        },
    ]

    /** The expanded evidence: redacted key/value pairs, or a note that there are none. */
    const detailRow = (row: AuditRow) => {
        const entries = redactDetail(row.detail)
        if (entries.length === 0) {
            return (
                <p className="text-muted-foreground text-xs">
                    This event recorded no evidence.
                </p>
            )
        }
        return (
            <dl className="grid gap-1 text-xs">
                {entries.map((entry) => (
                    <div key={entry.key} className="flex gap-2">
                        <dt className="text-muted-foreground w-40 shrink-0 font-mono">
                            {entry.key}
                        </dt>
                        <dd className="font-mono">
                            {entry.redacted ? (
                                <span className="text-destructive">
                                    (redacted — value never shown)
                                </span>
                            ) : (
                                entry.value
                            )}
                        </dd>
                    </div>
                ))}
            </dl>
        )
    }

    const newest = rows[0]
    const oldest = rows[rows.length - 1]
    const description =
        newest === undefined
            ? 'Newest first · UTC'
            : `${formatNumber(rows.length)} rows loaded${hasMore ? ' · more available' : ''} · ${formatTime(newest.createdAt)}`

    const windowParts = [
        `Showing ${formatNumber(rows.length)} loaded rows`,
        newest === undefined || oldest === undefined
            ? null
            : oldest === newest
              ? formatTime(newest.createdAt)
              : `${formatTime(newest.createdAt)}–${formatTime(oldest.createdAt)}`,
        canExport && rows.length > 0
            ? `export writes every matching row (cap ${formatNumber(AUDIT_EXPORT_CAP)}) with these filters`
            : null,
    ]
    const windowLine = windowParts
        .filter((part): part is string => part !== null)
        .join(' · ')

    if (!canRead) {
        return (
            <PageFrame
                template="list"
                eyebrow="Operations"
                title="Audit log"
                description={AUDIT_FRAME_DESCRIPTION}
            >
                <EmptyState
                    variant="denied"
                    title="Not for this account"
                    capability="audit:read"
                    reason="Reading the audit log needs a role that grants audit:read; ask a platform administrator to grant it."
                    action={{
                        label: 'Back to operations',
                        href: AuthDashboardOperations(),
                    }}
                />
            </PageFrame>
        )
    }

    return (
        <PageFrame
            template="list"
            eyebrow="Operations"
            title="Audit log"
            description={description}
            actions={
                canExport && rows.length > 0 ? (
                    <Button
                        variant="outline"
                        disabled={exportAudit.isPending}
                        onClick={() => void download()}
                    >
                        <Download className="mr-2 size-4" aria-hidden />
                        {exportAudit.isPending
                            ? 'Exporting…'
                            : 'Export'}
                    </Button>
                ) : null
            }
        >
            <AuditToolbar
                draft={draft}
                onDraftChange={(patch) => {
                    setTyped({
                        value: { ...draft, ...patch },
                        basedOn: urlDraft,
                    })
                }}
                from={params.from}
                to={params.to}
                onRangeChange={(patch) => {
                    setFilters(patch)
                }}
                active={filtersActive}
                onClear={clearFilters}
                views={AUDIT_VIEWS}
                view={params.view}
                onViewChange={(slug) => {
                    setFilters({ view: slug })
                }}
            />

            <p className="text-muted-foreground text-xs tabular-nums">
                {windowLine}
            </p>

            {query.isError && rows.length > 0 ? (
                <StaleMarker
                    lastLoadedAt={formatTime(query.dataUpdatedAt)}
                    onRetry={() => void query.refetch()}
                />
            ) : null}

            <DataTableShell
                label="Audit events"
                caption="Audit events, newest first"
                mobileFamily="B"
                columns={columns}
                rows={rows}
                rowKey={(row) => String(row.id)}
                isLoading={query.isPending}
                isFetching={query.isFetching && !query.isPending}
                error={query.error}
                onRetry={() => {
                    void query.refetch()
                }}
                stickyHeader
                rowActionsHeader="Detail"
                filtered={{
                    active: filtersActive,
                    onClear: clearFilters,
                    label: 'No events in this window',
                }}
                empty={
                    <EmptyState
                        title="No events recorded yet"
                        reason="Authentication and platform actions appear here as they happen."
                        docs="audit"
                    />
                }
                rowActions={(row) => {
                    const open = expanded.has(row.id)
                    const entries = redactDetail(row.detail)
                    const targetId = row.targetId
                    return (
                        <>
                            <Button
                                size="sm"
                                variant="ghost"
                                aria-expanded={open}
                                onClick={() => {
                                    toggleExpanded(row.id)
                                }}
                            >
                                {open ? (
                                    <ChevronDown
                                        className="mr-1 size-4"
                                        aria-hidden
                                    />
                                ) : (
                                    <ChevronRight
                                        className="mr-1 size-4"
                                        aria-hidden
                                    />
                                )}
                                Details
                                {entries.length > 0
                                    ? ` · ${String(entries.length)}`
                                    : ''}
                            </Button>
                            {targetId === null ? null : (
                                <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => {
                                        setFilters({ history: targetId })
                                    }}
                                >
                                    <History
                                        className="mr-1 size-4"
                                        aria-hidden
                                    />
                                    History
                                </Button>
                            )}
                        </>
                    )
                }}
                subRow={(row) =>
                    expanded.has(row.id) ? detailRow(row) : null
                }
            />

            {query.hasNextPage ? (
                <div className="flex justify-center">
                    <Button
                        variant="outline"
                        onClick={() => void query.fetchNextPage()}
                        disabled={query.isFetchingNextPage}
                    >
                        {query.isFetchingNextPage
                            ? 'Loading older events…'
                            : 'Load older events'}
                    </Button>
                </div>
            ) : null}

            <ResourceHistoryDialog
                targetId={params.history === '' ? null : params.history}
                open={params.history !== ''}
                onOpenChange={(open) => {
                    if (!open) setFilters({ history: '' })
                }}
            />
        </PageFrame>
    )
}

export { OperationsAuditPage as OperationsAuditView }
