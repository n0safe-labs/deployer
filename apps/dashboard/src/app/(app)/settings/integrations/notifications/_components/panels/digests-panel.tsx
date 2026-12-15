'use client'

import type { NotificationRouteDigestFlusherStatus } from '@deployer/bff-contracts/modules/notifications'
import {
    Button,
    DataTable,
    EmptyState,
    InlineAlert,
    KeyValueList,
    Num,
    Panel,
    ReadError,
    Section,
    SkeletonRows,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { useDigests, useFlushDigests } from '../hooks'
import {
    digestClaimWords,
    digestCopy,
    digestFlusherFreshness,
    digestFlusherFreshnessWords,
    digestRows,
    digestStatusWords,
    flusherBacklogWords,
    flusherCountsWords,
    flusherIntervalWords,
    flusherLeaseWords,
    readinessSummary,
    windowWords,
} from '../model'

function FlusherHealth({
    flusher,
}: {
    flusher: NotificationRouteDigestFlusherStatus
}) {
    const freshness = digestFlusherFreshnessWords(
        digestFlusherFreshness(flusher)
    )
    const lease = flusherLeaseWords(flusher)

    return (
        <div className="border-border border-b p-4">
            <Section
                as="h3"
                title={digestCopy.flusher.title}
                description={digestCopy.flusher.description}
            >
                <KeyValueList
                    items={[
                        {
                            label: digestCopy.flusher.freshnessLabel,
                            value: (
                                <span className="flex flex-wrap items-center gap-2">
                                    <StatusMark
                                        tone={freshness.tone}
                                        word={freshness.word}
                                    />
                                    <span className="text-muted-foreground text-sm">
                                        {freshness.detail}
                                    </span>
                                </span>
                            ),
                        },
                        {
                            label: digestCopy.flusher.workerLabel,
                            value: (
                                <span className="flex flex-wrap items-center gap-2">
                                    <StatusMark
                                        tone={lease.tone}
                                        word={lease.word}
                                    />
                                    {flusher.leaseOwner === null ? null : (
                                        <span className="text-muted-foreground text-sm">
                                            {digestCopy.flusher.leaseOwner}
                                            {': '}
                                            <span className="font-mono">
                                                {flusher.leaseOwner}
                                            </span>
                                        </span>
                                    )}
                                    {flusher.leaseExpiresAt === null ? null : (
                                        <span className="text-muted-foreground text-sm">
                                            {digestCopy.flusher.leaseExpires}
                                            {': '}
                                            <Time
                                                value={flusher.leaseExpiresAt}
                                            />
                                        </span>
                                    )}
                                </span>
                            ),
                        },
                        {
                            label: digestCopy.flusher.intervalLabel,
                            value: flusherIntervalWords(
                                flusher.intervalSeconds
                            ),
                        },
                        {
                            label: digestCopy.flusher.lastSuccessLabel,
                            value:
                                flusher.lastSuccessAt === null ? (
                                    digestCopy.flusher.never
                                ) : (
                                    <Time value={flusher.lastSuccessAt} />
                                ),
                        },
                        {
                            label: digestCopy.flusher.lastRunLabel,
                            value:
                                flusher.lastFinishedAt === null ? (
                                    digestCopy.flusher.never
                                ) : (
                                    <Time value={flusher.lastFinishedAt} />
                                ),
                        },
                        {
                            label: digestCopy.flusher.lastStartedLabel,
                            value:
                                flusher.lastStartedAt === null ? (
                                    digestCopy.flusher.never
                                ) : (
                                    <Time value={flusher.lastStartedAt} />
                                ),
                        },
                        {
                            label: digestCopy.flusher.lastErrorLabel,
                            value:
                                flusher.lastError === null ? (
                                    digestCopy.flusher.none
                                ) : (
                                    <span className="text-fault">
                                        {flusher.lastError}
                                    </span>
                                ),
                        },
                        {
                            label: digestCopy.flusher.backlogLabel,
                            value: flusherBacklogWords(
                                flusher.dueCount,
                                flusher.pendingCount
                            ),
                        },
                        {
                            label: digestCopy.flusher.countsLabel,
                            value: flusherCountsWords(flusher.counts),
                        },
                    ]}
                />
                <p className="text-muted-foreground text-sm">
                    {digestCopy.flusher.note}
                </p>
            </Section>
        </div>
    )
}

/**
 * Settings → Notifications → Digests.
 *
 * Due route digests are flushed by the background worker under per-digest claim
 * leases and the deterministic delivery ledger. The health header reports the
 * persisted heartbeat honestly (last success is the only freshness proof), the
 * table shows recent terminal rows and retryable queued rows, and "Flush due"
 * stays an explicit manual action through the same claim and ledger path.
 */
export function DigestsPanel() {
    const query = useDigests()
    const flush = useFlushDigests()
    const data = query.data
    const flusher = data?.flusher
    const rows = data === undefined ? [] : digestRows(data)
    const dueCount = flusher?.dueCount ?? 0
    const generatedAt = flusher?.generatedAt ?? ''
    const pendingContent = query.isPending && data === undefined

    return (
        <Panel
            title={digestCopy.panel.title}
            description={digestCopy.panel.description}
            meta={
                flusher === undefined
                    ? undefined
                    : digestCopy.panel.meta(
                          flusher.dueCount,
                          flusher.pendingCount
                      )
            }
            actions={
                <div className="flex flex-wrap gap-2">
                    <Button
                        variant="secondary"
                        loading={query.isFetching}
                        onClick={() => {
                            void query.refetch()
                        }}
                    >
                        {digestCopy.panel.refresh}
                    </Button>
                    <Button
                        variant="primary"
                        loading={flush.isPending}
                        disabled={dueCount === 0}
                        onClick={() => {
                            flush.mutate({ routeId: null })
                        }}
                    >
                        {digestCopy.panel.flushDue}
                    </Button>
                </div>
            }
        >
            {pendingContent ? (
                <div className="p-4">
                    <SkeletonRows rows={4} />
                </div>
            ) : query.isError && data === undefined ? (
                <div className="p-4">
                    <ReadError
                        what={digestCopy.panel.readWhat}
                        onRetry={() => {
                            void query.refetch()
                        }}
                    />
                </div>
            ) : data === undefined || flusher === undefined ? null : (
                <>
                    <FlusherHealth flusher={flusher} />
                    {query.isError ? (
                        <div className="p-4 pb-0">
                            <InlineAlert
                                tone="warn"
                                title={digestCopy.panel.staleTitle}
                            >
                                {digestCopy.panel.staleMessage}
                            </InlineAlert>
                        </div>
                    ) : null}
                    <DataTable
                        caption={digestCopy.panel.caption}
                        rows={rows}
                        getRowId={(digest) => digest.id}
                        columns={[
                            {
                                id: 'title',
                                header: digestCopy.panel.columns.event,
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
                                header: digestCopy.panel.columns.rule,
                                hideBelow: 'md',
                                cell: (digest) =>
                                    digest.routeName ??
                                    digestCopy.panel.deletedRule,
                            },
                            {
                                id: 'window',
                                header: digestCopy.panel.columns.window,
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
                                header: digestCopy.panel.columns.due,
                                cell: (digest) => (
                                    <Time
                                        value={digest.dueAt}
                                        mode={
                                            digest.due ? 'relative' : 'absolute'
                                        }
                                    />
                                ),
                            },
                            {
                                id: 'attempts',
                                header: digestCopy.panel.columns.attempts,
                                align: 'end',
                                hideBelow: 'md',
                                cell: (digest) => (
                                    <Num value={digest.attempts} />
                                ),
                            },
                            {
                                id: 'status',
                                header: digestCopy.panel.columns.status,
                                cell: (digest) => {
                                    const mark = digestStatusWords(
                                        digest.status
                                    )
                                    return (
                                        <div className="space-y-0.5">
                                            <StatusMark
                                                tone={mark.tone}
                                                word={mark.word}
                                            />
                                            {digest.lastError ===
                                            null ? null : (
                                                <span className="text-muted-foreground block text-xs">
                                                    {digest.lastError}
                                                </span>
                                            )}
                                        </div>
                                    )
                                },
                            },
                            {
                                id: 'claim',
                                header: digestCopy.panel.columns.claim,
                                hideBelow: 'lg',
                                cell: (digest) => {
                                    const claim = digestClaimWords(
                                        digest,
                                        generatedAt
                                    )
                                    return (
                                        <div className="space-y-0.5">
                                            <StatusMark
                                                tone={claim.tone}
                                                word={claim.word}
                                            />
                                            {digest.claimOwner ===
                                            null ? null : (
                                                <span className="text-muted-foreground block text-xs">
                                                    {
                                                        digestCopy.panel
                                                            .claimOwner
                                                    }
                                                    {': '}
                                                    <span className="font-mono">
                                                        {digest.claimOwner}
                                                    </span>
                                                </span>
                                            )}
                                            {digest.claimOwner === null ||
                                            digest.claimExpiresAt ===
                                                null ? null : (
                                                <span className="text-muted-foreground block text-xs">
                                                    {
                                                        digestCopy.panel
                                                            .claimExpires
                                                    }
                                                    {': '}
                                                    <Time
                                                        value={
                                                            digest.claimExpiresAt
                                                        }
                                                    />
                                                </span>
                                            )}
                                        </div>
                                    )
                                },
                            },
                            {
                                id: 'channels',
                                header: digestCopy.panel.columns.channels,
                                hideBelow: 'md',
                                cell: (digest) =>
                                    readinessSummary(digest.channels).words,
                            },
                        ]}
                        rowActions={(digest) => [
                            {
                                label: digestCopy.panel.flushRule,
                                disabled: !digest.due,
                                onSelect: () => {
                                    flush.mutate({ routeId: digest.routeId })
                                },
                            },
                        ]}
                        rowActionsLabel={(digest) =>
                            digestCopy.panel.actionsFor(digest.title)
                        }
                        pending={query.isFetching}
                        empty={
                            <EmptyState
                                title={digestCopy.panel.emptyTitle}
                                hint={digestCopy.panel.emptyHint}
                            />
                        }
                        maxHeight="none"
                    />
                </>
            )}
        </Panel>
    )
}
