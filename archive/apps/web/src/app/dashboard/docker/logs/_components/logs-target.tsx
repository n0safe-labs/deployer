'use client'

import { Status } from '@/components/dashboard/status/Status'
import { formatNumber } from '@/lib/format'
import { formatAbsolute } from '@/lib/format/time'

import type { ContainerLogTarget } from '../_hooks/use-container-log-source'

/** Dark-surface control: the console header owns this row, so it uses console tokens. */
const CONTROL =
    'h-6 max-md:h-11 rounded border border-[var(--console-rule)] bg-[var(--console-bg)] px-1 text-xs text-[var(--console-fg)] outline-none focus-visible:outline-2 focus-visible:outline-[var(--console-accent)]'

/**
 * The console's target row: which container, its engine state, and the time
 * window the URL seeded (with the only control that can clear it).
 *
 * Rendered inside `LogConsole`'s header, so it paints with `--console-*`, not the
 * page surface. A container id that is not in the loaded page still appears as
 * its own option, so a deep link streams instead of silently selecting a
 * neighbour.
 */
export function LogsTarget({
    targets,
    selectedId,
    total,
    since,
    until,
    onSelect,
    onClearWindow,
}: {
    targets: readonly ContainerLogTarget[]
    selectedId: string
    /** Server count for the picker; above `targets.length` the list is one page. */
    total: number
    since: string | null
    until: string | null
    onSelect: (id: string) => void
    onClearWindow: () => void
}) {
    const selected = targets.find((target) => target.id === selectedId)
    const windowLabel =
        since !== null || until !== null
            ? `${since === null ? 'start' : formatAbsolute(since)} → ${until === null ? 'now' : formatAbsolute(until)}`
            : null

    return (
        <span className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1">
                <span className="sr-only">Container</span>
                <select
                    className={CONTROL}
                    value={selectedId}
                    onChange={(event) => {
                        onSelect(event.target.value)
                    }}
                >
                    <option value="">Choose a container…</option>
                    {targets.map((target) => (
                        <option key={target.id} value={target.id}>
                            {target.name} ({target.status})
                        </option>
                    ))}
                </select>
            </label>
            {selected ? (
                <Status
                    model="container"
                    value={selected.status}
                    form="inline"
                    size="sm"
                />
            ) : null}
            {windowLabel !== null ? (
                <span className="flex items-center gap-1 text-xs">
                    <span>window {windowLabel}</span>
                    <button
                        type="button"
                        onClick={onClearWindow}
                        className="underline underline-offset-2 hover:text-[var(--console-fg)]"
                        style={{ color: 'var(--console-accent)' }}
                    >
                        Clear
                    </button>
                </span>
            ) : null}
            {total > targets.length ? (
                <span className="text-xs">
                    first {formatNumber(targets.length)} of{' '}
                    {formatNumber(total)}
                </span>
            ) : null}
        </span>
    )
}
