'use client'

import { ArrowUpRight } from 'lucide-react'
import Link from 'next/link'

import type { AttentionItem } from '@deployer/bff-contracts'

import { PageError } from '@/components/dashboard/PageStates'
import { Time } from '@/components/dashboard/relative-time'
import { ContentReserve } from '@/components/dashboard/Skeletons'
import { cn } from '@/lib/utils'
import { AuthDashboardOperations } from '@/routes'

import { QUEUE_PREVIEW_LIMIT } from '../_utils/thesis'

export type QueueMode = 'all' | 'mine'

/** One trailing verb per row; the row itself is the link to the object. */
const VERB: Record<AttentionItem['kind'], string> = {
    approval: 'Review',
    admission: 'Review',
    deployment: 'Open run',
    node: 'Open fleet',
    edge: 'Open edge',
    mesh: 'Open mesh',
}

const DOT = {
    blocking: 'bg-status-danger',
    action: 'bg-status-pending',
} as const

function QueueRow({
    item,
    canClose,
    focused,
}: {
    item: AttentionItem
    canClose: boolean
    focused: boolean
}) {
    return (
        <Link
            href={item.href}
            data-focus={focused ? '' : undefined}
            className="focus-visible:outline-ring hover:bg-accent/25 focus-visible:bg-accent/25 data-[focus]:bg-accent/15 flex items-start gap-3 px-3 py-3 transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2"
        >
            <span
                aria-hidden
                className={cn(
                    'mt-1.5 size-2 shrink-0 rounded-full',
                    DOT[item.severity]
                )}
            />
            <div className="min-w-0 flex-1">
                <p className="text-sm leading-5 font-medium">{item.title}</p>
                <p className="text-muted-foreground mt-0.5 text-xs leading-relaxed text-pretty">
                    {item.detail}
                </p>
                <p className="text-muted-foreground mt-1 flex flex-wrap items-baseline gap-x-2 text-xs">
                    <Time iso={item.createdAt} />
                    {item.seenAt === null ? (
                        <span className="text-foreground font-medium">new</span>
                    ) : null}
                    <span>
                        ·{' '}
                        {canClose ? (
                            'you can close this'
                        ) : (
                            <>
                                needs{' '}
                                <span className="font-mono">
                                    {item.owner.capability}
                                </span>
                            </>
                        )}
                    </span>
                </p>
            </div>
            <span className="text-muted-foreground flex shrink-0 items-center gap-1 text-xs font-medium">
                {VERB[item.kind]}
                <ArrowUpRight className="size-3" aria-hidden />
            </span>
        </Link>
    )
}

function emptyCopy(
    total: number,
    mode: QueueMode,
    notChecked: readonly string[]
): string {
    if (total > 0 && mode === 'mine') return 'No open row is yours to close.'
    if (total > 0) return 'Nothing is waiting on a human.'
    return notChecked.length === 0
        ? 'Nothing is waiting on a human.'
        : 'Nothing open. Some sources were not read.'
}

/**
 * "Needs you" — the server-derived queue, capped at five rows.
 *
 * The rows are the BFF's, not a re-derivation: severity, owner capability, age
 * and href all come from `bff.attention.list`, so this block cannot disagree
 * with the inbox or the bell. It adds the one thing the contract leaves to the
 * client — whether *this* session holds the capability that closes the row.
 *
 * The empty copy appears only when the sources that answered are empty too; a
 * source that failed is the band's `not checked` ledger, never "nothing here".
 */
export function AttentionQueue({
    items,
    capabilities,
    notChecked,
    mode,
    onModeChange,
    focus,
    pending,
    error,
    onRetry,
}: {
    items: readonly AttentionItem[]
    capabilities: ReadonlySet<string>
    notChecked: readonly string[]
    mode: QueueMode
    onModeChange: (mode: QueueMode) => void
    focus: string | null
    pending: boolean
    error: boolean
    onRetry: () => void
}) {
    const visible =
        mode === 'mine'
            ? items.filter((item) => capabilities.has(item.owner.capability))
            : items
    const rows = visible.slice(0, QUEUE_PREVIEW_LIMIT)
    const newCount = visible.filter((item) => item.seenAt === null).length
    const counts =
        visible.length === 0
            ? '0 open'
            : `${String(visible.length)} open${
                  newCount > 0 ? ` · ${String(newCount)} new` : ''
              }`

    return (
        <section className="border-border/60 border-t pt-3">
            <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-3">
                <div className="flex items-baseline gap-2">
                    <h2 className="font-display text-sm font-semibold">
                        Needs you
                    </h2>
                    <span className="text-muted-foreground text-xs tabular-nums">
                        {counts}
                    </span>
                </div>
                <div
                    role="group"
                    aria-label="Queue scope"
                    className="flex items-center gap-1 text-xs"
                >
                    {(['mine', 'all'] as const).map((value) => (
                        <button
                            key={value}
                            type="button"
                            aria-pressed={mode === value}
                            onClick={() => {
                                onModeChange(value)
                            }}
                            className={cn(
                                'focus-visible:outline-ring rounded px-1.5 py-0.5 capitalize focus-visible:outline-2',
                                mode === value
                                    ? 'text-foreground font-medium'
                                    : 'text-muted-foreground hover:text-foreground'
                            )}
                        >
                            {value === 'mine' ? 'Mine' : 'All'}
                        </button>
                    ))}
                </div>
            </header>

            {pending ? (
                <ContentReserve
                    shape="lines"
                    count={3}
                    label="Reading the queue…"
                    className="mt-2"
                />
            ) : error ? (
                <PageError
                    register="blocked"
                    title="The queue could not be read"
                    message="The attention sources did not answer. Nothing here is evidence that nothing is wrong."
                    onRetry={onRetry}
                />
            ) : rows.length === 0 ? (
                <p className="text-muted-foreground px-3 py-4 text-sm">
                    {emptyCopy(items.length, mode, notChecked)}
                </p>
            ) : (
                <ul className="divide-border/40 mt-1 divide-y">
                    {rows.map((item) => (
                        <li key={item.id}>
                            <QueueRow
                                item={item}
                                canClose={capabilities.has(
                                    item.owner.capability
                                )}
                                focused={focus === item.id}
                            />
                        </li>
                    ))}
                </ul>
            )}

            {!pending && !error && visible.length > QUEUE_PREVIEW_LIMIT ? (
                <AuthDashboardOperations.Link className="text-muted-foreground hover:text-foreground focus-visible:outline-ring mt-1 inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium focus-visible:outline-2">
                    All {String(visible.length)} in Operations
                    <ArrowUpRight className="size-3" aria-hidden />
                </AuthDashboardOperations.Link>
            ) : null}
        </section>
    )
}
