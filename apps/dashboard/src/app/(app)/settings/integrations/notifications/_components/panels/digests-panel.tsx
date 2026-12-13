'use client'

import {
    Button,
    DataTable,
    EmptyState,
    Panel,
    ReadError,
    SkeletonRows,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { useDigests, useFlushDigests } from '../hooks'
import { digestStatusWords, readinessSummary, windowWords } from '../model'

/**
 * Settings → Notifications → Digests.
 *
 * A digest is an event a route held for its window. Nothing sends on a timer:
 * the panel opens with what is waiting, and "Flush due" is the explicit action.
 * Flushing reuses the digest's deterministic ledger key, so pressing it again
 * after a partial failure cannot double-send a channel that already delivered.
 */
export function DigestsPanel() {
    const query = useDigests()
    const flush = useFlushDigests()
    const data = query.data
    const digests = data?.digests ?? []
    const dueCount = data?.dueCount ?? 0

    return (
        <Panel
            title="Digests"
            description="Events a rule held for a digest window. Flushing sends the waiting batch through the same channels and delivery ledger as an alert; a channel with no credentials is reported, never called."
            meta={
                data === undefined
                    ? undefined
                    : `${String(dueCount)} due of ${String(data.pendingCount)} waiting`
            }
            actions={
                <Button
                    variant="primary"
                    loading={flush.isPending}
                    disabled={dueCount === 0}
                    onClick={() => {
                        flush.mutate({ routeId: null })
                    }}
                >
                    Flush due
                </Button>
            }
        >
            {query.isPending && data === undefined ? (
                <div className="p-4">
                    <SkeletonRows rows={3} />
                </div>
            ) : (
                <DataTable
                    caption="Queued route digests"
                    rows={digests}
                    getRowId={(digest) => digest.id}
                    columns={[
                        {
                            id: 'title',
                            header: 'Event',
                            primary: true,
                            cell: (digest) => (
                                <div className="space-y-0.5">
                                    <span className="font-medium">
                                        {digest.title}
                                    </span>
                                    <span className="text-muted-foreground block text-xs">
                                        {digest.eventType}
                                    </span>
                                </div>
                            ),
                        },
                        {
                            id: 'route',
                            header: 'Rule',
                            hideBelow: 'md',
                            cell: (digest) =>
                                digest.routeName ?? 'Deleted rule',
                        },
                        {
                            id: 'window',
                            header: 'Window',
                            hideBelow: 'lg',
                            cell: (digest) => (
                                <span className="text-muted-foreground">
                                    {windowWords(
                                        Math.max(
                                            0,
                                            Math.round(
                                                (Date.parse(digest.dueAt) -
                                                    Date.parse(
                                                        digest.occurredAt
                                                    )) /
                                                    60_000
                                            )
                                        )
                                    )}
                                </span>
                            ),
                        },
                        {
                            id: 'due',
                            header: 'Due',
                            cell: (digest) => (
                                <Time
                                    value={digest.dueAt}
                                    mode={digest.due ? 'relative' : 'absolute'}
                                />
                            ),
                        },
                        {
                            id: 'status',
                            header: 'Status',
                            cell: (digest) => (
                                <div className="space-y-0.5">
                                    <StatusMark
                                        tone={
                                            digestStatusWords(digest.status)
                                                .tone
                                        }
                                        word={
                                            digestStatusWords(digest.status)
                                                .word
                                        }
                                    />
                                    {digest.lastError === null ? null : (
                                        <span className="text-muted-foreground block text-xs">
                                            {digest.lastError}
                                        </span>
                                    )}
                                </div>
                            ),
                        },
                        {
                            id: 'channels',
                            header: 'Channels',
                            hideBelow: 'md',
                            cell: (digest) =>
                                readinessSummary(digest.channels).words,
                        },
                    ]}
                    rowActions={(digest) => [
                        {
                            label: 'Flush this rule',
                            disabled: !digest.due,
                            onSelect: () => {
                                flush.mutate({ routeId: digest.routeId })
                            },
                        },
                    ]}
                    rowActionsLabel={(digest) => `Actions for ${digest.title}`}
                    loading={query.isPending}
                    error={
                        query.isError && data === undefined ? (
                            <ReadError
                                what="the queued digests"
                                onRetry={() => void query.refetch()}
                            />
                        ) : undefined
                    }
                    empty={
                        <EmptyState
                            title="No digest waiting"
                            hint="A routing rule with a digest window holds its matching events here until the window ends."
                        />
                    }
                    maxHeight="none"
                />
            )}
        </Panel>
    )
}
