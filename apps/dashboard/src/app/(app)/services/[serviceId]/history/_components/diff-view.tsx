'use client'

import { useMemo } from 'react'

import { cn } from '@deployer/ui/dashboard'

import {
    collapseDiff,
    diffStats,
    type DiffGap,
    type DiffLine,
} from '@/domains/service-config/model'

/**
 * A unified line diff: old and new line numbers, a +/- sign (so it never relies on colour), added
 * lines on the live tint, removed lines on the fault tint. Scrolls inside itself, keyboard
 * focusable. Unchanged runs fold into "N unchanged lines" unless `full`.
 */
export function DiffView({
    lines,
    label,
    full = false,
    maxHeight = '28rem',
}: {
    lines: readonly DiffLine[]
    label: string
    full?: boolean
    maxHeight?: string
}) {
    const entries = useMemo<readonly (DiffLine | DiffGap)[]>(
        () => (full ? lines : collapseDiff(lines, 3)),
        [lines, full]
    )
    return (
        <div className="border-border bg-muted/50 rounded-lg border">
            <div
                role="region"
                aria-label={label}
                tabIndex={0}
                style={{ maxHeight }}
                className="overflow-auto py-2 font-mono text-sm leading-5"
            >
                <div className="w-max min-w-full">
                    {entries.map((entry, index) => {
                        if (entry.kind === 'gap') {
                            return (
                                <div
                                    key={`gap-${String(index)}`}
                                    className="text-muted-foreground px-4 py-1 text-xs"
                                >
                                    {entry.hidden} unchanged{' '}
                                    {entry.hidden === 1 ? 'line' : 'lines'}
                                </div>
                            )
                        }
                        const sign =
                            entry.kind === 'add'
                                ? '+'
                                : entry.kind === 'del'
                                  ? '−'
                                  : ' '
                        return (
                            <div
                                key={`${String(entry.oldNo)}-${String(entry.newNo)}-${String(index)}`}
                                className={cn(
                                    'flex whitespace-pre',
                                    entry.kind === 'add' &&
                                        'bg-live-soft text-live',
                                    entry.kind === 'del' &&
                                        'bg-fault-soft text-fault'
                                )}
                            >
                                <span
                                    aria-hidden
                                    className="text-muted-foreground w-10 shrink-0 pr-2 text-right text-xs leading-5 tabular-nums select-none"
                                >
                                    {entry.oldNo ?? ''}
                                </span>
                                <span
                                    aria-hidden
                                    className="text-muted-foreground w-10 shrink-0 pr-2 text-right text-xs leading-5 tabular-nums select-none"
                                >
                                    {entry.newNo ?? ''}
                                </span>
                                <span className="w-5 shrink-0 text-center select-none">
                                    <span className="sr-only">
                                        {entry.kind === 'add'
                                            ? 'Added: '
                                            : entry.kind === 'del'
                                              ? 'Removed: '
                                              : ''}
                                    </span>
                                    <span aria-hidden>{sign}</span>
                                </span>
                                <span className="pr-4">
                                    {entry.text === '' ? ' ' : entry.text}
                                </span>
                            </div>
                        )
                    })}
                </div>
            </div>
        </div>
    )
}

/** "+3 −1" as words for a heading or a panel meta. */
export function diffSummary(lines: readonly DiffLine[]): string {
    const { added, removed } = diffStats(lines)
    if (added === 0 && removed === 0) return 'No changes'
    return `${String(added)} added, ${String(removed)} removed`
}
