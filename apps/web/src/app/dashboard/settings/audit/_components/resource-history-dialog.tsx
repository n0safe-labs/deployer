'use client'

import { History, ShieldAlert } from 'lucide-react'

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

import { useAuditEvents } from '@/domains/audit/hooks'
import { auditSentence } from '@/domains/audit/sentence'
import { getErrorMessage } from '@/lib/orpc/typed-errors'

import { auditActor } from '../_utils/audit-actor'

import { AuditActorCell } from './audit-actor-cell'

/**
 * One resource's history (WEB-079).
 *
 * The audit read filters by `targetId`, which is the same join a per-service or
 * per-project History tab needs — this dialog is that read behind a row action,
 * so the projects owner can mount the same query as a tab without a new
 * contract.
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
    const query = useAuditEvents(
        { targetId: targetId ?? undefined, limit: 20 },
        { enabled: open && targetId !== null }
    )
    const rows = query.data?.pages.flatMap((page) => page.data) ?? []

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-3xl">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2">
                        <History className="size-4" />
                        History
                    </DialogTitle>
                    <DialogDescription>
                        Every recorded event that names this resource as its
                        target, newest first. Values are never shown.
                        {targetId === null ? ' This row has no target id.' : ''}
                    </DialogDescription>
                </DialogHeader>

                {targetId === null ? (
                    <p className="text-muted-foreground flex items-center gap-2 text-sm">
                        <ShieldAlert className="size-4" />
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
                            Retry
                        </Button>
                    </div>
                ) : query.isLoading ? (
                    <div className="space-y-2">
                        {Array.from({ length: 4 }, (_, index) => (
                            <Skeleton key={index} className="h-8 w-full" />
                        ))}
                    </div>
                ) : rows.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        No recorded event names this resource.
                    </p>
                ) : (
                    <ol className="max-h-96 space-y-2 overflow-y-auto pr-1">
                        {rows.map((row) => (
                            <li
                                key={row.id}
                                className="rounded-md border px-3 py-2 text-sm"
                            >
                                <div className="flex flex-wrap items-center gap-2">
                                    <Badge
                                        variant="outline"
                                        className="font-mono"
                                    >
                                        {row.action}
                                    </Badge>
                                    <span className="text-muted-foreground text-xs">
                                        {row.createdAt.toLocaleString()}
                                    </span>
                                    <AuditActorCell actor={auditActor(row)} />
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
                )}

                {query.hasNextPage ? (
                    <Button
                        variant="outline"
                        size="sm"
                        disabled={query.isFetchingNextPage}
                        onClick={() => void query.fetchNextPage()}
                    >
                        Load older events
                    </Button>
                ) : null}
            </DialogContent>
        </Dialog>
    )
}
