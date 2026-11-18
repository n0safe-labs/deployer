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
import { Fragment, useMemo, useState } from 'react'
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
import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@n0safe-labs/ui/components/shadcn/table'

import { AUTH_AUDIT_ACTIONS } from '@deployer/auth/audit'

import { PageErrorState, PageHeader } from '@/components/dashboard'
import { useAuditEvents, useAuditExport } from '@/domains/audit/hooks'
import { redactDetail } from '@/domains/audit/redact'
import { auditSentence } from '@/domains/audit/sentence'
import { useCan } from '@/lib/access/permissions'
import { formatDateTime } from '@/lib/format/date'
import { getErrorMessage } from '@/lib/orpc/typed-errors'

import { AuditActorCell } from './_components/audit-actor-cell'
import { ResourceHistoryDialog } from './_components/resource-history-dialog'
import { auditActor } from './_utils/audit-actor'
import { auditFilters } from './_utils/audit-filter'

const LIMITS = [50, 100, 200] as const

/** Hand a CSV string to the browser as a download. */
function downloadCsv(csv: string): void {
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `audit-${new Date().toISOString().slice(0, 10)}.csv`
    link.click()
    URL.revokeObjectURL(url)
}

/**
 * Settings → Audit log.
 *
 * `audit:read` is the same capability the API checks, so a custom role that holds it can open the page. The rows name
 * actors and targets, which is why the API gates the read at all.
 */
function SettingsAuditPage() {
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
                query: { ...filters, limit: 5000 },
            })
            downloadCsv(result.csv)
            if (result.truncated) {
                toast.warning(
                    `Exported ${String(result.rows)} rows — the 5000-row cap applied. Narrow the filters for the rest.`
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

    return (
        <div className="space-y-6">
            <PageHeader
                eyebrow="Settings"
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
                        Rows are the authentication and administration events the
                        audit API returns (read-only). A row carries no actor kind,
                        so actors are labelled from id conventions: UUID = user,{' '}
                        <code>node-*</code> = mesh member, otherwise a named system
                        component. Values are redacted by key before rendering,
                        never echoed when the producer stored a credential.
                    </p>
                    <p>
                        There is no retention setting, no live stream and no JSON
                        export in the contract — only the CSV export below. The
                        per-resource History action reads the same log filtered by
                        target.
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
                        title={
                            canExport
                                ? undefined
                                : 'Exporting needs the audit:export capability'
                        }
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

            {query.isError ? (
                <PageErrorState
                    title="Could not read the audit log"
                    message={getErrorMessage(query.error)}
                    onRetry={() => void query.refetch()}
                />
            ) : (
                <Card>
                    <CardContent className="p-0">
                        {query.isLoading ? (
                            <div className="space-y-2 p-6">
                                {Array.from({ length: 5 }, (_, index) => (
                                    <Skeleton
                                        key={index}
                                        className="h-9 w-full"
                                    />
                                ))}
                            </div>
                        ) : (
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead>When</TableHead>
                                        <TableHead>What happened</TableHead>
                                        <TableHead>Actor</TableHead>
                                        <TableHead>Target</TableHead>
                                        <TableHead>Source</TableHead>
                                        <TableHead className="text-right">
                                            Detail
                                        </TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {rows.map((row) => {
                                        const open = expanded.has(row.id)
                                        const entries = redactDetail(row.detail)
                                        return (
                                            <Fragment key={row.id}>
                                                <TableRow>
                                                    <TableCell className="text-sm whitespace-nowrap">
                                                        {formatDateTime(
                                                            row.createdAt
                                                        )}
                                                    </TableCell>
                                                    <TableCell className="text-sm">
                                                        <p>
                                                            {auditSentence({
                                                                action:
                                                                    row.action,
                                                                targetId:
                                                                    row.targetId,
                                                                actor:
                                                                    row.actorId ??
                                                                    'an unauthenticated caller',
                                                            })}
                                                        </p>
                                                        <p className="text-muted-foreground font-mono text-xs">
                                                            {row.action}
                                                        </p>
                                                    </TableCell>
                                                    <TableCell>
                                                        <AuditActorCell
                                                            actor={auditActor(
                                                                row
                                                            )}
                                                        />
                                                    </TableCell>
                                                    <TableCell className="font-mono text-xs">
                                                        {row.targetId ?? '—'}
                                                    </TableCell>
                                                    <TableCell className="text-muted-foreground text-xs">
                                                        {row.ip ?? '—'}
                                                    </TableCell>
                                                    <TableCell className="text-right">
                                                        <div className="flex justify-end gap-1">
                                                            <Button
                                                                size="sm"
                                                                variant="ghost"
                                                                aria-expanded={
                                                                    open
                                                                }
                                                                onClick={() => {
                                                                    toggleExpanded(
                                                                        row.id
                                                                    )
                                                                }}
                                                            >
                                                                {open ? (
                                                                    <ChevronDown className="mr-1 size-3.5" />
                                                                ) : (
                                                                    <ChevronRight className="mr-1 size-3.5" />
                                                                )}
                                                                {entries.length ===
                                                                0
                                                                    ? 'none'
                                                                    : `${String(entries.length)} field(s)`}
                                                            </Button>
                                                            <Button
                                                                size="sm"
                                                                variant="outline"
                                                                disabled={
                                                                    row.targetId ===
                                                                    null
                                                                }
                                                                title={
                                                                    row.targetId ===
                                                                    null
                                                                        ? 'This event names no target to join on'
                                                                        : 'Every recorded event for this target'
                                                                }
                                                                onClick={() => {
                                                                    setHistoryTarget(
                                                                        row.targetId
                                                                    )
                                                                }}
                                                            >
                                                                <History className="mr-1 size-3.5" />
                                                                History
                                                            </Button>
                                                        </div>
                                                    </TableCell>
                                                </TableRow>
                                                {open ? (
                                                    <TableRow>
                                                        <TableCell
                                                            colSpan={6}
                                                            className="bg-muted/40"
                                                        >
                                                            {entries.length ===
                                                            0 ? (
                                                                <p className="text-muted-foreground text-xs">
                                                                    This event
                                                                    recorded no
                                                                    detail.
                                                                </p>
                                                            ) : (
                                                                <dl className="grid gap-1 text-xs">
                                                                    {entries.map(
                                                                        (
                                                                            entry
                                                                        ) => (
                                                                            <div
                                                                                key={
                                                                                    entry.key
                                                                                }
                                                                                className="flex gap-2"
                                                                            >
                                                                                <dt className="text-muted-foreground w-40 shrink-0 font-mono">
                                                                                    {
                                                                                        entry.key
                                                                                    }
                                                                                </dt>
                                                                                <dd className="font-mono">
                                                                                    {entry.redacted ? (
                                                                                        <span className="text-destructive">
                                                                                            (redacted
                                                                                            —
                                                                                            value
                                                                                            never
                                                                                            shown)
                                                                                        </span>
                                                                                    ) : (
                                                                                        entry.value
                                                                                    )}
                                                                                </dd>
                                                                            </div>
                                                                        )
                                                                    )}
                                                                </dl>
                                                            )}
                                                        </TableCell>
                                                    </TableRow>
                                                ) : null}
                                            </Fragment>
                                        )
                                    })}
                                    {rows.length === 0 ? (
                                        <TableRow>
                                            <TableCell
                                                colSpan={6}
                                                className="text-muted-foreground py-8 text-center text-sm"
                                            >
                                                No events match these filters.
                                            </TableCell>
                                        </TableRow>
                                    ) : null}
                                </TableBody>
                            </Table>
                        )}
                    </CardContent>
                </Card>
            )}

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

export { SettingsAuditPage as SettingsAuditView }
