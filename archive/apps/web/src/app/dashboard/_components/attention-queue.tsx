'use client'

import {
    ArrowUpRight,
    Globe,
    Network,
    Rocket,
    Server,
    ShieldCheck,
    UserPlus,
} from 'lucide-react'
import Link from 'next/link'

import type { AttentionItem } from '@deployer/bff-contracts'

import { PageError } from '@/components/dashboard/PageStates'
import { Time } from '@/components/dashboard/relative-time'
import { ContentReserve } from '@/components/dashboard/Skeletons'
import { cn } from '@/lib/utils'
import { AuthDashboardOperations } from '@/routes'

import { QUEUE_PREVIEW_LIMIT } from '../_utils/thesis'

import type { LucideIcon } from 'lucide-react'

export type QueueMode = 'all' | 'mine'

/** One icon per kind of row, so a queue of mixed work scans by shape before it is read. */
const KIND_ICON: Record<AttentionItem['kind'], LucideIcon> = {
    approval: ShieldCheck,
    admission: UserPlus,
    deployment: Rocket,
    node: Server,
    edge: Globe,
    mesh: Network,
}

const SEVERITY = {
    blocking: {
        label: 'Blocking',
        tile: 'bg-status-danger/12 text-status-danger',
        chip: 'bg-status-danger/12 text-status-danger',
    },
    action: {
        label: 'Needs action',
        tile: 'bg-status-pending/12 text-status-pending',
        chip: 'bg-status-pending/12 text-status-pending',
    },
} as const

/** One trailing verb per row; the row itself is the link to the object. */
const VERB: Record<AttentionItem['kind'], string> = {
    approval: 'Review',
    admission: 'Review',
    deployment: 'Open run',
    node: 'Open fleet',
    edge: 'Open edge',
    mesh: 'Open mesh',
}

function QueueRow({
    item,
    canClose,
    focused,
}: {
    item: AttentionItem
    canClose: boolean
    focused: boolean
}) {
    const Icon = KIND_ICON[item.kind]
    const tone = SEVERITY[item.severity]
    return (
        <Link
            href={item.href}
            data-focus={focused ? '' : undefined}
            className="group focus-visible:outline-ring hover:bg-muted/40 focus-visible:bg-muted/40 data-[focus]:bg-primary/5 flex items-start gap-3.5 px-4 py-3.5 transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2"
        >
            <span
                aria-hidden
                className={cn(
                    'flex size-9 shrink-0 items-center justify-center rounded-lg',
                    tone.tile
                )}
            >
                <Icon className="size-[18px]" />
            </span>
            <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <p className="text-sm leading-5 font-medium">{item.title}</p>
                    <span
                        className={cn(
                            'rounded-md px-1.5 py-0.5 text-[11px] leading-none font-semibold',
                            tone.chip
                        )}
                    >
                        {tone.label}
                    </span>
                    {item.seenAt === null ? (
                        <span className="bg-primary/12 text-primary rounded-md px-1.5 py-0.5 text-[11px] leading-none font-semibold">
                            new
                        </span>
                    ) : null}
                </div>
                <p className="text-muted-foreground mt-1 text-[13px] leading-relaxed text-pretty">
                    {item.detail}
                </p>
                <p className="text-muted-foreground mt-1.5 flex flex-wrap items-baseline gap-x-1.5 text-xs">
                    <Time iso={item.createdAt} />
                    <span aria-hidden>·</span>
                    {canClose ? (
                        <span>you can close this</span>
                    ) : (
                        <span>
                            needs{' '}
                            <span className="font-mono">
                                {item.owner.capability}
                            </span>
                        </span>
                    )}
                </p>
            </div>
            <span className="text-muted-foreground group-hover:text-foreground flex shrink-0 items-center gap-1 pt-0.5 text-xs font-medium transition-colors">
                {VERB[item.kind]}
                <ArrowUpRight className="size-4" aria-hidden />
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
 * "Inbox" — the server-derived queue, capped at five rows.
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
        <section className="bg-card border-border/60 overflow-hidden rounded-2xl border shadow-sm">
            <header className="border-border/50 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b px-4 py-3">
                <div className="flex items-center gap-2.5">
                    <h2 className="font-display text-base font-semibold">
                        Inbox
                    </h2>
                    <span className="bg-muted text-muted-foreground rounded-full px-2 py-0.5 text-xs font-medium tabular-nums">
                        {counts}
                    </span>
                </div>
                <div
                    role="group"
                    aria-label="Inbox scope"
                    className="bg-muted/60 flex items-center gap-0.5 rounded-lg p-0.5 text-xs"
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
                                'focus-visible:outline-ring rounded-md px-3 py-1 font-medium capitalize transition-colors focus-visible:outline-2',
                                mode === value
                                    ? 'bg-card text-foreground shadow-sm'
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
                    className="p-4"
                />
            ) : error ? (
                <PageError
                    register="blocked"
                    title="The queue could not be read"
                    message="The attention sources did not answer. Nothing here is evidence that nothing is wrong."
                    onRetry={onRetry}
                />
            ) : rows.length === 0 ? (
                <p className="text-muted-foreground px-4 py-8 text-center text-sm">
                    {emptyCopy(items.length, mode, notChecked)}
                </p>
            ) : (
                <ul className="divide-border/50 divide-y">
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
                <AuthDashboardOperations.Link className="text-muted-foreground hover:text-foreground focus-visible:outline-ring border-border/50 flex items-center justify-center gap-1 border-t px-4 py-2.5 text-xs font-medium focus-visible:outline-2">
                    All {String(visible.length)} in Operations
                    <ArrowUpRight className="size-4" aria-hidden />
                </AuthDashboardOperations.Link>
            ) : null}
        </section>
    )
}
