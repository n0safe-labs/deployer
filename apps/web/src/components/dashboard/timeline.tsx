'use client'

import { formatDateTime } from '@/lib/format/date'
import { cn } from '@/lib/utils'

import { statusToneClasses, type StatusTone } from './status'

/**
 * One timeline for run history, node lifecycle and audit history: a hairline
 * spine, a state dot plus its word (never colour alone), a mono timestamp or
 * `no timestamp recorded`. Resolved steps never animate; only a pending one
 * may, and even then `motion-reduce` wins.
 */

export type TimelineState = 'ok' | 'failed' | 'pending'

export interface TimelineEntry {
    /** ISO timestamp, or `null` when the record genuinely has none. */
    at: string | null
    label: string
    detail?: string
    state: TimelineState
    /** Overrides the state's tone (e.g. a cancelled step in neutral). */
    tone?: StatusTone
}

const STATE_TONE: Record<TimelineState, StatusTone> = {
    ok: 'live',
    failed: 'danger',
    pending: 'pending',
}

const STATE_WORD: Record<TimelineState, string> = {
    ok: 'Done',
    failed: 'Failed',
    pending: 'Pending',
}

/** Entries older than this, measured back from the newest recorded time, collapse. */
export const RECENT_WINDOW_MS = 60 * 60_000

function timestamp(at: string | null): number | null {
    if (at === null) return null
    const value = Date.parse(at)
    return Number.isFinite(value) ? value : null
}

/**
 * Split the ordered entries into the last hour and the older block. The
 * reference is the newest *recorded* time, not the wall clock, so a historic
 * run still shows its final hour expanded. An entry without a timestamp
 * stays visible: it cannot be proven old.
 */
export function splitTimeline(
    entries: readonly TimelineEntry[],
    windowMs = RECENT_WINDOW_MS
): { recent: TimelineEntry[]; older: TimelineEntry[] } {
    const times = entries
        .map((entry) => timestamp(entry.at))
        .filter((value): value is number => value !== null)
    if (times.length === 0) return { recent: [...entries], older: [] }
    const newest = Math.max(...times)
    const cutoff = newest - windowMs
    const recent: TimelineEntry[] = []
    const older: TimelineEntry[] = []
    for (const entry of entries) {
        const at = timestamp(entry.at)
        if (at === null || at >= cutoff) recent.push(entry)
        else older.push(entry)
    }
    return { recent, older }
}

function Entry({
    entry,
    orientation,
}: {
    entry: TimelineEntry
    orientation: 'vertical' | 'horizontal'
}) {
    const tone = entry.tone ?? STATE_TONE[entry.state]
    const animating = entry.state === 'pending'
    return (
        <li
            className={cn(
                'relative min-w-0',
                orientation === 'horizontal' && 'min-w-32'
            )}
        >
            <span
                className={cn(
                    'absolute size-2 rounded-full',
                    orientation === 'vertical'
                        ? '-left-5 top-1.5'
                        : '-top-5 left-0',
                    statusToneClasses[tone],
                    animating && 'animate-pulse motion-reduce:animate-none'
                )}
                aria-hidden
            />
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="text-sm font-medium">{entry.label}</span>
                <span className="text-muted-foreground text-xs">
                    {STATE_WORD[entry.state]}
                </span>
                {entry.at === null ? (
                    <span className="text-muted-foreground font-mono text-xs">
                        no timestamp recorded
                    </span>
                ) : (
                    <time
                        dateTime={entry.at}
                        className="text-muted-foreground font-mono text-xs tabular-nums"
                    >
                        {formatDateTime(entry.at)}
                    </time>
                )}
            </div>
            {entry.detail === undefined ? null : (
                <p className="text-muted-foreground mt-0.5 text-sm break-words">
                    {entry.detail}
                </p>
            )}
        </li>
    )
}

function List({
    entries,
    orientation,
    label,
}: {
    entries: readonly TimelineEntry[]
    orientation: 'vertical' | 'horizontal'
    label: string
}) {
    return (
        <ol
            aria-label={label}
            // Horizontal timelines scroll; with no focusable child the region
            // needs its own tab stop (axe scrollable-region-focusable).
            tabIndex={orientation === 'horizontal' ? 0 : undefined}
            className={cn(
                'border-border',
                orientation === 'vertical'
                    ? 'space-y-3 border-l pl-4'
                    : 'relative flex gap-6 overflow-x-auto border-t pt-4'
            )}
        >
            {entries.map((entry, index) => (
                <Entry
                    key={`${entry.label}-${String(index)}`}
                    entry={entry}
                    orientation={orientation}
                />
            ))}
        </ol>
    )
}

export function Timeline({
    entries,
    orientation = 'vertical',
    label = 'Timeline',
    className,
}: {
    /** In the order the caller derived them; never re-sorted here. */
    entries: readonly TimelineEntry[]
    orientation?: 'vertical' | 'horizontal'
    /** Accessible name for the list. */
    label?: string
    className?: string
}) {
    const { recent, older } = splitTimeline(entries)
    return (
        <div className={cn('space-y-3', className)}>
            <List entries={recent} orientation={orientation} label={label} />
            {older.length === 0 ? null : (
                <details>
                    <summary className="text-muted-foreground cursor-pointer text-xs font-medium">
                        Older than 1 hour ({older.length})
                    </summary>
                    <div className="mt-3">
                        <List
                            entries={older}
                            orientation={orientation}
                            label={`${label}: older than 1 hour`}
                        />
                    </div>
                </details>
            )}
        </div>
    )
}
