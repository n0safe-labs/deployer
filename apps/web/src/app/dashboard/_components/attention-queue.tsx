'use client'

import { ArrowUpRight } from 'lucide-react'
import Link from 'next/link'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'

import { StatusDot } from '@/components/dashboard'
import { useAttention } from '@/domains/attention/hooks'

import { Panel, PanelHeader } from './panel'
import { RelativeTime } from '@/components/dashboard/relative-time'

/** One viewport holds five rows; the rest live in the operations inbox. */
const QUEUE_LIMIT = 5

/**
 * "Needs you" — the server-derived attention queue.
 *
 * The rows are not re-derived here: the BFF fans out to approvals, admissions,
 * the newest deployment per service and the edge/mesh, and returns one ordered
 * list. The page only caps it. `sections` reports per-source success, so a
 * source that failed is named instead of being read as "nothing found".
 */
export function AttentionQueue() {
    const attention = useAttention('open')
    const total = attention.data?.items.length ?? 0
    const items = (attention.data?.items ?? []).slice(0, QUEUE_LIMIT)
    const unread = (attention.data?.sections ?? []).filter(
        (section) => !section.ok
    )

    return (
        <Panel>
            <PanelHeader
                title="Needs you"
                meta={
                    attention.data === undefined
                        ? undefined
                        : total > QUEUE_LIMIT
                          ? `${String(QUEUE_LIMIT)} of ${String(total)} open`
                          : `${String(total)} open`
                }
            />

            {attention.isPending ? (
                <div aria-busy="true" className="divide-border/40 divide-y">
                    {[0, 1, 2].map((i) => (
                        <div
                            key={i}
                            className="flex items-start gap-3 px-4 py-3"
                        >
                            <Skeleton className="mt-1 size-2 rounded-full" />
                            <div className="flex-1 space-y-1.5">
                                <Skeleton className="h-3.5 w-56 max-w-full" />
                                <Skeleton className="h-3 w-80 max-w-full" />
                            </div>
                        </div>
                    ))}
                </div>
            ) : attention.isError ? (
                <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                    <p className="text-muted-foreground flex-1 text-sm">
                        The attention queue could not be read.
                    </p>
                    <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                            void attention.refetch()
                        }}
                    >
                        Try again
                    </Button>
                </div>
            ) : (
                <>
                    {items.length === 0 ? (
                        <p className="text-muted-foreground px-4 py-3 text-sm">
                            {unread.length === 0
                                ? 'Nothing is waiting on a human.'
                                : 'No open row from the sources that answered.'}
                        </p>
                    ) : (
                        <ul className="divide-border/40 divide-y">
                            {items.map((item) => (
                                <li key={item.id}>
                                    <Link
                                        href={item.href}
                                        className="hover:bg-accent/25 focus-visible:bg-accent/25 focus-visible:outline-ring flex items-start gap-3 px-4 py-3 transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2"
                                    >
                                        <StatusDot
                                            tone={
                                                item.severity === 'blocking'
                                                    ? 'danger'
                                                    : 'pending'
                                            }
                                            className="mt-1.5"
                                        />
                                        <div className="min-w-0 flex-1">
                                            <p className="text-sm font-medium">
                                                {item.title}
                                            </p>
                                            <p className="text-muted-foreground mt-0.5 text-xs leading-relaxed text-pretty">
                                                {item.detail}
                                            </p>
                                            <p className="text-muted-foreground mt-1 text-xs">
                                                first seen{' '}
                                                <RelativeTime
                                                    value={item.createdAt}
                                                />
                                            </p>
                                        </div>
                                        <ArrowUpRight
                                            className="text-muted-foreground mt-1 size-3.5 shrink-0"
                                            aria-hidden
                                        />
                                    </Link>
                                </li>
                            ))}
                        </ul>
                    )}
                    {unread.length > 0 ? (
                        <p className="border-border/50 text-muted-foreground border-t px-4 py-2 text-xs">
                            Not checked:{' '}
                            {unread
                                .map((section) => section.name)
                                .join(', ')}
                            .
                        </p>
                    ) : null}
                </>
            )}
        </Panel>
    )
}
