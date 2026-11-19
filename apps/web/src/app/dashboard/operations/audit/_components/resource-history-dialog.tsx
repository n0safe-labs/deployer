'use client'

import { useQuery } from '@tanstack/react-query'
import { History } from 'lucide-react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from '@n0safe-labs/ui/components/shadcn/dialog'
import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'

import { auditEndpoints } from '@/domains/audit/endpoints'
import { auditSentence } from '@/domains/audit/sentence'
import { formatDateTime } from '@/lib/format/date'
import { getErrorMessage } from '@/lib/orpc/typed-errors'

import { auditActor } from '../_utils/audit-actor'

import { AuditActorCell } from './audit-actor-cell'

/** One read: the newest 20 events that name this target, plus the server's count. */
const HISTORY_LIMIT = 20

/**
 * One resource's history (WEB-079).
 *
 * The audit read filters by `targetId`, which is the same join a per-service or
 * per-project History tab needs. The dialog is opened by `?history=<id>`, so a
 * decision trail is linkable and survives a reload.
 */
export function ResourceHistoryDialog({
    targetId,
    open,
    onOpenChange,
}: {
    targetId: string | null
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const query = useQuery({
        ...auditEndpoints.list.queryOptions({
            input: { query: { targetId: targetId ?? '', limit: HISTORY_LIMIT } },
        }),
        enabled: open && targetId !== null,
        staleTime: 15_000,
    })
    const rows = query.data?.data ?? []
    const hasMore = query.data?.meta.hasMore === true

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-3xl">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2">
                        <History className="size-4" aria-hidden />
                        History
                    </DialogTitle>
                    <DialogDescription>
                        Every recorded event that names{' '}
                        <span className="font-mono">{targetId ?? '—'}</span> as
                        its target, newest first. Values are redacted before
                        rendering.
                    </DialogDescription>
                </DialogHeader>

                {targetId === null ? (
                    <p className="text-muted-foreground text-sm">
                        The event carries no target, so there is nothing to join
                        on.
                    </p>
                ) : query.isError ? (
                    <div className="space-y-2">
                        <p className="text-sm">
                            Could not read this resource&apos;s history:{' '}
                            {getErrorMessage(query.error)}
                        </p>
                        <Button
                            variant="outline"
                            size="sm"
                            onClick={() => void query.refetch()}
                        >
                            Try again
                        </Button>
                    </div>
                ) : query.isPending ? (
                    <div className="space-y-2">
                        {Array.from({ length: 4 }, (_, index) => (
                            <Skeleton key={index} className="h-10 w-full" />
                        ))}
                    </div>
                ) : rows.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        No recorded event names this resource.
                    </p>
                ) : (
                    <>
                        <ol className="max-h-96 space-y-2 overflow-y-auto pr-1">
                            {rows.map((row) => (
                                <li
                                    key={row.id}
                                    className="rounded-md border px-3 py-2 text-sm"
                                >
                                    <div className="flex flex-wrap items-center gap-2">
                                        <time
                                            dateTime={row.createdAt.toISOString()}
                                            className="text-muted-foreground font-mono text-xs whitespace-nowrap"
                                        >
                                            {formatDateTime(row.createdAt)}
                                        </time>
                                        <Badge
                                            variant="outline"
                                            className="font-mono text-xs"
                                        >
                                            {row.action}
                                        </Badge>
                                        <AuditActorCell
                                            actor={auditActor(row)}
                                        />
                                    </div>
                                    <p className="mt-1">
                                        {auditSentence({
                                            action: row.action,
                                            targetId: row.targetId,
                                            actor:
                                                row.actorId ??
                                                'an unauthenticated caller',
                                        })}
                                    </p>
                                </li>
                            ))}
                        </ol>
                        {hasMore ? (
                            <p className="text-muted-foreground text-xs">
                                Newest {rows.length} events shown; older ones
                                exist.
                            </p>
                        ) : null}
                    </>
                )}
            </DialogContent>
        </Dialog>
    )
}
