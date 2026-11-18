'use client'

import Link from 'next/link'

import type { IncidentTimelineEntry } from '@deployer/bff-contracts'

import { Time } from '@/components/dashboard/relative-time'
import { RECENT_WINDOW_MS } from '@/components/dashboard/timeline'
import { formatDateTime } from '@/lib/format/date'
import { cn } from '@/lib/utils'

import {
    groupByHour,
    KIND_LABEL,
    splitAtWindow,
    TONE_DOT,
} from '../_utils/strip'

/**
 * The incident strip (`35 §2`): one ordered history of alert, runs, rollbacks,
 * notes and the recovery check, each with a server timestamp.
 *
 * It reuses the `Timeline` primitive's grammar (hairline spine, one 8 px tone
 * dot, 12 px mono time, the "older than 1 hour" collapse via
 * `RECENT_WINDOW_MS`) but not its component: `Timeline` prints its own
 * Done/Failed/Pending word and accepts no `href`, and an incident entry must
 * name its kind and link to the run it reports. Wave 3 can absorb both props
 * (`kindWord`, `href`) into the primitive and delete this.
 */
export function IncidentTimeline({
    entries,
}: {
    entries: readonly IncidentTimelineEntry[]
}) {
    const { recent, older } = splitAtWindow(entries, RECENT_WINDOW_MS)

    return (
        <div className="space-y-4">
            <EntryList entries={recent} label="Incident timeline" />
            {older.length === 0 ? null : (
                <details>
                    <summary className="text-muted-foreground cursor-pointer text-xs font-medium">
                        Older than 1 hour ({older.length})
                    </summary>
                    <div className="mt-3 space-y-4">
                        {groupByHour(older).map((group) => (
                            <div key={group.hour}>
                                <p className="text-muted-foreground mb-2 font-mono text-xs tabular-nums">
                                    {formatDateTime(group.hour)}
                                </p>
                                <EntryList
                                    entries={group.entries}
                                    label={`Incident timeline: ${formatDateTime(group.hour)}`}
                                />
                            </div>
                        ))}
                    </div>
                </details>
            )}
        </div>
    )
}

function EntryList({
    entries,
    label,
}: {
    entries: readonly IncidentTimelineEntry[]
    label: string
}) {
    return (
        <ol
            aria-label={label}
            className="border-border/60 space-y-4 border-l pl-5"
        >
            {entries.map((entry, index) => (
                <Entry key={`${entry.at}-${entry.kind}-${String(index)}`} entry={entry} />
            ))}
        </ol>
    )
}

function Entry({ entry }: { entry: IncidentTimelineEntry }) {
    return (
        <li className="relative">
            <span
                aria-hidden
                className={cn(
                    'absolute top-1.5 -left-[25px] size-2 rounded-full',
                    TONE_DOT[entry.tone]
                )}
            />
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <span className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                    {KIND_LABEL[entry.kind]}
                </span>
                {entry.href === null ? (
                    <span className="text-sm font-medium">{entry.title}</span>
                ) : (
                    <Link
                        href={entry.href}
                        className="text-sm font-medium underline-offset-4 hover:underline"
                    >
                        {entry.title}
                    </Link>
                )}
            </div>
            {entry.detail === null ? null : (
                <p className="text-muted-foreground mt-0.5 text-sm break-words whitespace-pre-line">
                    {entry.detail}
                </p>
            )}
            <p className="mt-1 flex flex-wrap items-baseline gap-x-2">
                <Time
                    iso={entry.at}
                    className="text-muted-foreground font-mono text-xs tabular-nums"
                />
                {entry.runId === undefined ? null : (
                    <span className="text-muted-foreground font-mono text-xs">
                        run {entry.runId.slice(0, 8)}
                    </span>
                )}
            </p>
        </li>
    )
}
