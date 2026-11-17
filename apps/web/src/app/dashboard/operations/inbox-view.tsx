'use client'

import { Inbox, RefreshCw } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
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
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'
import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'
import { useSafeQueryParamStatesFromZod } from '@n0safe-labs/use-safe-query-param-states-from-zod'

import type { Permission } from '@deployer/auth/authz'
import type { AttentionItem } from '@deployer/bff-contracts'

import {
    EmptyState,
    FilteredEmptyState,
    PageErrorState,
    PageHeader,
} from '@/components/dashboard'
import {
    useAttention,
    useDismissAttention,
    useMarkAttentionSeen,
    useSnoozeAttention,
} from '@/domains/attention/hooks'
import { useCapabilities } from '@/lib/access/permissions'
import { getErrorMessage } from '@/lib/orpc/typed-errors'

import { RelativeTime } from '@/components/dashboard/relative-time'

import { ApprovalReviewDialog } from './_components/approval-review-dialog'
import { InboxItemRow } from './_components/inbox-item-row'
import {
    INBOX_FILTER_KINDS,
    INBOX_KIND_LABELS,
    INBOX_QUERY_SCHEMA,
    INBOX_STATE_LABELS,
    INBOX_STATES,
} from './_models/inbox-view'
import {
    failedSections,
    filterInboxItems,
    sortInboxItems,
} from './_utils/inbox-items'

/** `approval:<requestId>` → `<requestId>`; the dialog reads the request itself. */
function approvalIdOf(item: AttentionItem): string | null {
    return item.kind === 'approval' && item.id.startsWith('approval:')
        ? item.id.slice('approval:'.length)
        : null
}

/**
 * Operations → Inbox.
 *
 * One queue for everything a human has to close: approvals, capacity requests,
 * the latest failed deployment per service, the public edge and the mesh. The
 * rows are derived by the BFF (`bff.attention.list`), so the bell, the dashboard
 * preview and this page cannot disagree about what "needs you" means.
 *
 * Filters are the URL (`?state=&type=`), decisions stay with the page that owns
 * them — except approvals, which are decided in a dialog here because their
 * href points back at this queue.
 */
function OperationsInboxPage() {
    const [query, setQuery] = useSafeQueryParamStatesFromZod(INBOX_QUERY_SCHEMA)
    const attention = useAttention(query.state)
    const markSeen = useMarkAttentionSeen()
    const snooze = useSnoozeAttention()
    const dismiss = useDismissAttention()
    const capabilities = useCapabilities()
    const [reviewId, setReviewId] = useState<string | null>(null)

    // Opening the inbox advances the seen watermark once; anything that appears
    // afterwards is the "New" the row badge means. One write per user, not a
    // read receipt per row.
    const marked = useRef(false)
    const markSeenMutate = markSeen.mutate
    useEffect(() => {
        if (marked.current) return
        marked.current = true
        markSeenMutate({})
    }, [markSeenMutate])

    const items = useMemo(
        () =>
            filterInboxItems(
                sortInboxItems(attention.data?.items ?? []),
                query.type
            ),
        [attention.data, query.type]
    )
    const all = attention.data?.items ?? []
    const failed = failedSections(attention.data?.sections ?? [])
    const open = query.state === 'open'

    const onSnooze = (item: AttentionItem, hours: number) => {
        snooze.mutate(
            {
                fingerprint: item.fingerprint,
                until: new Date(
                    Date.now() + hours * 60 * 60 * 1000
                ).toISOString(),
            },
            {
                onSuccess: () => {
                    toast.success(
                        `Snoozed for ${hours === 24 ? '1 day' : `${String(hours)} h`}`
                    )
                },
                onError: (error) => {
                    toast.error(getErrorMessage(error))
                },
            }
        )
    }

    const onDismiss = (item: AttentionItem) => {
        dismiss.mutate(
            { fingerprint: item.fingerprint },
            {
                onSuccess: () => {
                    toast.success('Dismissed until the evidence changes')
                },
                onError: (error) => {
                    toast.error(getErrorMessage(error))
                },
            }
        )
    }

    const blocking = all.filter((item) => item.severity === 'blocking').length
    const kindLabel =
        query.type === 'all' ? null : INBOX_KIND_LABELS[query.type]

    return (
        <div className="space-y-6">
            <PageHeader
                eyebrow="Operations"
                title="Inbox"
                description="Everything waiting on a human: approvals, capacity requests, failed rollouts and edge or mesh faults. Severity first, then age. Approvals are decided here; every other row opens the page that owns the fix."
                badge={
                    attention.data === undefined ? undefined : (
                        <Badge variant="secondary">
                            {all.length}{' '}
                            {query.state === 'open' ? 'open' : query.state}
                        </Badge>
                    )
                }
                actions={
                    <Button
                        variant="outline"
                        size="icon"
                        onClick={() => void attention.refetch()}
                        disabled={attention.isFetching}
                        aria-label="Refresh the inbox"
                    >
                        <RefreshCw
                            className={`size-4 ${attention.isFetching ? 'animate-spin' : ''}`}
                        />
                    </Button>
                }
            />

            {failed.length > 0 ? (
                <Alert>
                    <AlertTitle>Some sources did not answer</AlertTitle>
                    <AlertDescription>
                        Rows from {failed.join(', ')} are missing from this
                        read. An empty list here is not proof that nothing is
                        wrong.
                    </AlertDescription>
                </Alert>
            ) : null}

            {attention.isError ? (
                <PageErrorState
                    title="Could not read the inbox"
                    message={getErrorMessage(attention.error)}
                    onRetry={() => void attention.refetch()}
                />
            ) : (
                <Card>
                    <CardHeader>
                        <CardTitle>Queue</CardTitle>
                        <CardDescription className="flex flex-wrap items-center gap-x-1.5">
                            <span>
                                {open
                                    ? `${String(blocking)} blocking · ${String(all.length - blocking)} action`
                                    : `${String(all.length)} ${INBOX_STATE_LABELS[query.state].toLowerCase()}`}
                            </span>
                            <span aria-hidden>·</span>
                            <span>
                                read{' '}
                                <RelativeTime
                                    value={attention.data?.generatedAt}
                                />
                            </span>
                        </CardDescription>
                    </CardHeader>
                    <CardContent className="p-0">
                        <div className="flex flex-wrap items-end gap-3 border-b px-4 py-3">
                            <div className="w-40">
                                <label
                                    className="mb-1 block text-sm font-medium"
                                    htmlFor="inbox-state"
                                >
                                    Show
                                </label>
                                <Select
                                    value={query.state}
                                    onValueChange={(state) => {
                                        setQuery({
                                            state:
                                                INBOX_STATES.find(
                                                    (value) => value === state
                                                ) ?? 'open',
                                        })
                                    }}
                                >
                                    <SelectTrigger id="inbox-state">
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {INBOX_STATES.map((state) => (
                                            <SelectItem
                                                key={state}
                                                value={state}
                                            >
                                                {INBOX_STATE_LABELS[state]}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                            <div className="w-44">
                                <label
                                    className="mb-1 block text-sm font-medium"
                                    htmlFor="inbox-type"
                                >
                                    Type
                                </label>
                                <Select
                                    value={query.type}
                                    onValueChange={(type) => {
                                        setQuery({
                                            type:
                                                INBOX_FILTER_KINDS.find(
                                                    (value) => value === type
                                                ) ?? 'all',
                                        })
                                    }}
                                >
                                    <SelectTrigger id="inbox-type">
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="all">
                                            All types
                                        </SelectItem>
                                        {INBOX_FILTER_KINDS.map((kind) => (
                                            <SelectItem key={kind} value={kind}>
                                                {INBOX_KIND_LABELS[kind]}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                        </div>

                        {attention.isPending ? (
                            <div className="space-y-2 p-4">
                                {[0, 1, 2].map((index) => (
                                    <Skeleton
                                        key={index}
                                        className="h-20 w-full"
                                    />
                                ))}
                            </div>
                        ) : all.length === 0 ? (
                            <div className="p-6">
                                <EmptyState
                                    icon={Inbox}
                                    title={
                                        open
                                            ? 'Nothing is waiting on a human'
                                            : `Nothing is ${INBOX_STATE_LABELS[query.state].toLowerCase()}`
                                    }
                                    description={
                                        open
                                            ? 'Approvals, capacity requests, failed rollouts and edge or mesh faults appear here while they are open. A resolved source disappears on its own.'
                                            : 'Snoozed rows come back when their time is up; dismissed rows come back when their evidence changes.'
                                    }
                                />
                            </div>
                        ) : items.length === 0 ? (
                            <div className="p-6">
                                <FilteredEmptyState
                                    label={
                                        kindLabel === null
                                            ? 'No rows match this view.'
                                            : `No ${kindLabel.toLowerCase()} rows.`
                                    }
                                    onClear={() => {
                                        setQuery({ type: 'all' })
                                    }}
                                />
                            </div>
                        ) : (
                            <ul className="divide-border/40 divide-y">
                                {items.map((item) => (
                                    <InboxItemRow
                                        key={item.id}
                                        item={item}
                                        canAct={capabilities.includes(
                                            item.owner.capability as Permission
                                        )}
                                        quietable={open}
                                        busy={
                                            snooze.isPending ||
                                            dismiss.isPending
                                        }
                                        onReview={(row) => {
                                            setReviewId(approvalIdOf(row))
                                        }}
                                        onSnooze={onSnooze}
                                        onDismiss={onDismiss}
                                    />
                                ))}
                            </ul>
                        )}
                    </CardContent>
                </Card>
            )}

            <p className="text-muted-foreground text-xs">
                Rows are derived, not stored: a source that resolves removes its
                row. Snooze and dismiss are per-user and keyed to the evidence,
                so a changed failure reopens the row. Opening this page advances
                your seen watermark; blocking rows cannot be snoozed or
                dismissed.
            </p>

            <ApprovalReviewDialog
                approvalId={reviewId}
                onClose={() => {
                    setReviewId(null)
                }}
            />
        </div>
    )
}

export { OperationsInboxPage as OperationsInboxView }
