'use client'

import { cn } from '@/lib/utils'

import {
    INBOX_FILTER_KINDS,
    INBOX_KIND_LABELS,
    INBOX_STATES,
    INBOX_STATE_LABELS,
    type InboxFilterKind,
    type InboxOwnerFilter,
    type InboxSort,
    type InboxState,
} from '../_models/inbox-view'

import type { ReactNode } from 'react'


function Chip({
    pressed,
    onClick,
    children,
}: {
    pressed: boolean
    onClick: () => void
    children: ReactNode
}) {
    return (
        <button
            type="button"
            aria-pressed={pressed}
            onClick={onClick}
            className={cn(
                'focus-visible:ring-ring/60 inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs transition-colors outline-none focus-visible:ring-2',
                pressed
                    ? 'border-foreground/25 bg-foreground text-background font-medium'
                    : 'border-border/70 text-muted-foreground hover:text-foreground'
            )}
        >
            {children}
        </button>
    )
}

/**
 * The inbox's filter row: one chip per value, every chip a URL write.
 *
 * Counts are per kind *of the pool the owner filter leaves*, so `Approval 1`
 * always matches what pressing it shows. There is no count on the state chips:
 * each state is a separate read, and inventing one from the current payload
 * would be a number about a list you cannot see.
 */
export function InboxChips({
    state,
    type,
    owner,
    sort,
    counts,
    onChange,
}: {
    state: InboxState
    type: InboxFilterKind | 'all'
    owner: InboxOwnerFilter
    sort: InboxSort
    counts: { all: number; kinds: Record<InboxFilterKind, number> }
    onChange: (patch: {
        state?: InboxState
        type?: InboxFilterKind | 'all'
        owner?: InboxOwnerFilter
        sort?: InboxSort
    }) => void
}) {
    return (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <div
                role="group"
                aria-label="Queue state"
                className="flex flex-wrap items-center gap-1.5"
            >
                {INBOX_STATES.map((value) => (
                    <Chip
                        key={value}
                        pressed={state === value}
                        onClick={() => {
                            onChange({ state: value })
                        }}
                    >
                        {INBOX_STATE_LABELS[value]}
                    </Chip>
                ))}
            </div>
            <div
                role="group"
                aria-label="Filter by kind"
                className="flex flex-wrap items-center gap-1.5"
            >
                <Chip
                    pressed={type === 'all'}
                    onClick={() => {
                        onChange({ type: 'all' })
                    }}
                >
                    All
                    <span className="tabular-nums">{counts.all}</span>
                </Chip>
                {INBOX_FILTER_KINDS.map((kind) => (
                    <Chip
                        key={kind}
                        pressed={type === kind}
                        onClick={() => {
                            onChange({ type: kind })
                        }}
                    >
                        {INBOX_KIND_LABELS[kind]}
                        <span className="tabular-nums">
                            {counts.kinds[kind]}
                        </span>
                    </Chip>
                ))}
            </div>
            <div
                role="group"
                aria-label="Ownership and order"
                className="flex flex-wrap items-center gap-1.5"
            >
                <Chip
                    pressed={owner === 'mine'}
                    onClick={() => {
                        onChange({ owner: owner === 'mine' ? 'all' : 'mine' })
                    }}
                >
                    Mine
                </Chip>
                <Chip
                    pressed={sort === 'age'}
                    onClick={() => {
                        onChange({
                            sort: sort === 'age' ? 'severity' : 'age',
                        })
                    }}
                >
                    Age
                </Chip>
            </div>
        </div>
    )
}
