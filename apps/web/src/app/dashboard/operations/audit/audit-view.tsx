'use client'

import {
    ChevronDown,
    ChevronRight,
    Download,
    History,
    Info,
    RefreshCw,
    ShieldAlert,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import {
    Alert,
    AlertDescription,
    AlertTitle,
} from '@n0safe-labs/ui/components/shadcn/alert'
import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'

import { AUTH_AUDIT_ACTIONS } from '@deployer/auth/audit'

import { PageHeader } from '@/components/dashboard'
import { EmptyState } from '@/components/dashboard/EmptyState'
import {
    DataTableShell,
    type DataTableColumn,
} from '@/components/data-table/DataTableShell'
import { useAuditEvents, useAuditExport } from '@/domains/audit/hooks'
import { redactDetail } from '@/domains/audit/redact'
import { auditSentence } from '@/domains/audit/sentence'
import { useCan } from '@/lib/access/permissions'
import { downloadText, exportFilename, withCsvHeader } from '@/lib/export'
import { formatDateTime } from '@/lib/format/date'
import { getErrorMessage } from '@/lib/orpc/typed-errors'

import { AuditActorCell } from './_components/audit-actor-cell'
import { ResourceHistoryDialog } from './_components/resource-history-dialog'
import { auditActor } from './_utils/audit-actor'
import { auditFilters } from './_utils/audit-filter'

const LIMITS = [50, 100, 200] as const

/** The 5000-row server cap, printed in the file header so the limit travels with it. */
const EXPORT_CAP = 5000

/**
 * Operations → Audit log.
 *
 * `audit:read` is the same capability the API checks, so a custom role that holds it can open the page. The rows name
 * actors and targets, which is why the API gates the read at all.
 */
function OperationsAuditPage() {
    const canRead = useCan('audit:read')
    const canExport = useCan('audit:export')
    const [action, setAction] = useState('')
    const [actorId, setActorId] = useState('')
    const [targetId, setTargetId] = useState('')
    const [limit, setLimit] = useState<number>(50)
    // Expanded rows show the redacted detail; the history dialog joins one target's rows.
    const [expanded, setExpanded] = useState<ReadonlySet<number>>(new Set())
    const [historyTarget, setHistoryTarget] = useState<string | null>()

    // One payload for the list and the export, so a new filter cannot reach only one of them.
    const filters = auditFilters({ action, actorId, targetId })

    const query = useAuditEvents({ ...filters, limit }, { enabled: canRead })
    const exportAudit = useAuditExport()
    const rows = useMemo(
        () => query.data?.pages.flatMap((page) => page.data) ?? [],
        [query.data]
    )

    if (!canRead) {
        return (
            <Alert>
                <ShieldAlert className="size-4" />
                <AlertTitle>Not for this account</AlertTitle>
                <AlertDescription>
                    Reading the audit log needs the <code>audit:read</code>{' '}
                    capability.
                </AlertDescription>
            </Alert>
        )
    }

    const download = async () => {
        try {
            const result = await exportAudit.mutateAsync({
                query: { ...filters, limit: EXPORT_CAP },
            })
            const generated = new Date()
            const csv = withCsvHeader(result.csv, {
                route: 'operations/audit',
                filters: { action, actorId, targetId },
                rows: result.rows,
                cap: EXPORT_CAP,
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
                    filters: { action, actorId, targetId },
                    generated,
                }),
                'text/csv;charset=utf-8'
            )
            if (result.truncated) {
                toast.warning(
                    `Exported ${String(result.rows)} rows — the ${String(EXPORT_CAP)}-row cap applied. Narrow the filters for the rest.`
                )
            }
        } catch (error) {
            toast.error(getErrorMessage(error))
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

    type AuditRow = (typeof rows)[number]

    const columns: DataTableColumn<AuditRow>[] = [
        {
            id: 'when',
            header: 'When',
            nowrap: true,
            className: 'text-sm',
            cell: (row) => formatDateTime(row.createdAt),
        },
        {
            id: 'what',
            header: 'What happened',
            className: 'text-sm',
            cell: (row) => (
                <>
                    <p>
                        {auditSentence({
                            action: row.action,
                            targetId: row.targetId,
                            actor: row.actorId ?? 'an unauthenticated caller',
                        })}
                    </p>
                    <p className="text-muted-foreground font-mono text-xs">
                        {row.action}
                    </p>
                </>
            ),
        },
        {
            id: 'actor',
            header: 'Actor',
            cell: (row) => <AuditActorCell actor={auditActor(row)} />,
        },
        {
            id: 'target',
            header: 'Target',
            className: 'font-mono text-xs',
            cell: (row) => row.targetId ?? '—',
        },
        {
            id: 'source',
            header: 'Source',
            className: 'text-muted-foreground text-xs',
            cell: (row) => row.ip ?? '—',
        },
    ]

    /** The expanded detail: redacted key/value pairs, or a note that there are none. */
    const detailRow = (row: AuditRow) => {
        const entries = redactDetail(row.detail)
        if (entries.length === 0) {
            return (
                <p className="text-muted-foreground text-xs">
                    This event recorded no detail.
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

    return (
        <div className="space-y-6">
            <PageHeader
                eyebrow="Operations"
                title="Audit log"
                description="Every authentication and administration action the platform recorded: who did it, to whom, from where. Newest first."
                badge={
                    <Badge variant="secondary">
                        {query.hasNextPage
                            ? `${String(rows.length)}+`
                            : String(rows.length)}
                    </Badge>
                }
            />

            <Alert>
                <Info className="size-4" />
                <AlertTitle>What this view can and cannot show</AlertTitle>
                <AlertDescription className="space-y-1">
                    <p>
                        Rows are the authentication and administration events
                        the audit API returns (read-only). A row carries no
                        actor kind, so actors are labelled from id conventions:
                        UUID = user, <code>node-*</code> = mesh member,
                        otherwise a named system component. Values are redacted
                        by key before rendering, never echoed when the producer
                        stored a credential.
                    </p>
                    <p>
                        There is no retention setting, no live stream and no
                        JSON export in the contract — only the CSV export below.
                        The per-resource History action reads the same log
                        filtered by target.
                    </p>
                </AlertDescription>
            </Alert>

            <Card>
                <CardHeader>
                    <CardTitle>Filters</CardTitle>
                    <CardDescription>
                        Matching is exact. Leave a field empty to include every
                        value; the newest {limit} events are shown here, and the
                        export covers every matching event (up to 5000).
                    </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-wrap items-end gap-3">
                    <div className="min-w-48 flex-1">
                        <label
                            className="mb-1 block text-sm font-medium"
                            htmlFor="audit-action"
                        >
                            Action
                        </label>
                        <Input
                            id="audit-action"
                            list="audit-actions"
                            placeholder="role-change"
                            value={action}
                            onChange={(event) => {
                                setAction(event.target.value)
                            }}
                        />
                        <datalist id="audit-actions">
                            {AUTH_AUDIT_ACTIONS.map((name) => (
                                <option key={name} value={name} />
                            ))}
                        </datalist>
                    </div>
                    <div className="min-w-48 flex-1">
                        <label
                            className="mb-1 block text-sm font-medium"
                            htmlFor="audit-actor"
                        >
                            Actor id
                        </label>
                        <Input
                            id="audit-actor"
                            value={actorId}
                            onChange={(event) => {
                                setActorId(event.target.value)
                            }}
                        />
                    </div>
                    <div className="min-w-48 flex-1">
                        <label
                            className="mb-1 block text-sm font-medium"
                            htmlFor="audit-target"
                        >
                            Target id
                        </label>
                        <Input
                            id="audit-target"
                            value={targetId}
                            onChange={(event) => {
                                setTargetId(event.target.value)
                            }}
                        />
                    </div>
                    <div className="w-32">
                        <label
                            className="mb-1 block text-sm font-medium"
                            htmlFor="audit-limit"
                        >
                            Events shown
                        </label>
                        <Select
                            value={String(limit)}
                            onValueChange={(value) => {
                                setLimit(Number(value))
                            }}
                        >
                            <SelectTrigger id="audit-limit">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {LIMITS.map((size) => (
                                    <SelectItem key={size} value={String(size)}>
                                        {size}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>
                    <Button
                        variant="outline"
                        onClick={() => void query.refetch()}
                        disabled={query.isFetching}
                    >
                        <RefreshCw
                            className={
                                query.isFetching
                                    ? 'size-4 animate-spin'
                                    : 'size-4'
                            }
                        />
                        Refresh
                    </Button>
                    <Button
                        variant="outline"
                        onClick={() => void download()}
                        disabled={exportAudit.isPending || !canExport}
                    >
                        <Download className="size-4" />
                        Export all matching
                    </Button>
                </CardContent>
            </Card>

            {query.hasNextPage ? (
                <p className="text-muted-foreground text-sm">
                    Showing the newest {rows.length} events. Older events are
                    outside this window — load them below, or export every
                    matching event.
                </p>
            ) : null}

            <Card>
                <CardContent>
                    <DataTableShell
                        label="Audit events"
                        rows={rows}
                        columns={columns}
                        rowKey={(row) => String(row.id)}
                        isLoading={query.isLoading}
                        isFetching={query.isFetching}
                        error={query.error}
                        onRetry={() => {
                            void query.refetch()
                        }}
                        stickyHeader
                        rowActionsHeader="Detail"
                        filtered={{
                            active:
                                action !== '' ||
                                actorId !== '' ||
                                targetId !== '',
                            onClear: () => {
                                setAction('')
                                setActorId('')
                                setTargetId('')
                            },
                            label: 'No events match these filters.',
                        }}
                        empty={
                            <EmptyState
                                icon={History}
                                title="No events recorded yet"
                                description="Authentication and administration actions appear here as they happen."
                            />
                        }
                        rowActions={(row) => {
                            const open = expanded.has(row.id)
                            const entries = redactDetail(row.detail)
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
                                            <ChevronDown className="mr-1 size-3.5" />
                                        ) : (
                                            <ChevronRight className="mr-1 size-3.5" />
                                        )}
                                        {entries.length === 0
                                            ? 'none'
                                            : `${String(entries.length)} field(s)`}
                                    </Button>
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        disabled={row.targetId === null}
                                        title={
                                            row.targetId === null
                                                ? 'This event names no target to join on'
                                                : 'Every recorded event for this target'
                                        }
                                        onClick={() => {
                                            setHistoryTarget(row.targetId)
                                        }}
                                    >
                                        <History className="mr-1 size-3.5" />
                                        History
                                    </Button>
                                </>
                            )
                        }}
                        subRow={(row) =>
                            expanded.has(row.id) ? detailRow(row) : null
                        }
                    />
                </CardContent>
            </Card>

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
                targetId={historyTarget ?? null}
                open={historyTarget !== undefined}
                onOpenChange={(open) => {
                    if (!open) setHistoryTarget(undefined)
                }}
            />
        </div>
    )
}

export { OperationsAuditPage as OperationsAuditView }
