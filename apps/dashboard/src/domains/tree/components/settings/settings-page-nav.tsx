'use client'

import { cn, Select } from '@deployer/ui/dashboard'

import { OVERVIEW_PAGE, type VisiblePage } from './pages/pages'

export interface PageEntry {
    id: string
    label: string
    /** Settings with a value of their own on this node, shown as a quiet count. */
    setHere: number
}

/** The overview first, then one entry per visible page. */
export function pageEntries(
    pages: readonly VisiblePage[],
    setHere: ReadonlyMap<string, number>
): PageEntry[] {
    return [
        { id: OVERVIEW_PAGE, label: 'Overview', setHere: 0 },
        ...pages.map((page) => ({
            id: page.id,
            label: page.label,
            setHere: setHere.get(page.id) ?? 0,
        })),
    ]
}

/**
 * The pages of the settings, one visible at a time: a plain list at the left from `lg`, a Select on
 * a phone. It is navigation, not a disclosure: nothing expands.
 */
export function SettingsPageNav({
    entries,
    current,
    onSelect,
}: {
    entries: readonly PageEntry[]
    current: string
    onSelect: (id: string) => void
}) {
    return (
        <>
            <nav aria-label="Settings pages" className="hidden lg:block">
                <ul className="space-y-0.5">
                    {entries.map((entry) => {
                        const selected = entry.id === current
                        return (
                            <li key={entry.id}>
                                <button
                                    type="button"
                                    aria-current={selected ? 'page' : undefined}
                                    onClick={() => {
                                        onSelect(entry.id)
                                    }}
                                    className={cn(
                                        'flex min-h-9 w-full items-center justify-between gap-2 rounded-lg border-l-2 px-3 text-left text-sm',
                                        selected
                                            ? 'border-l-live bg-muted text-foreground font-medium'
                                            : 'text-muted-foreground hover:bg-muted hover:text-foreground border-l-transparent'
                                    )}
                                >
                                    <span className="min-w-0 truncate">
                                        {entry.label}
                                    </span>
                                    {entry.setHere > 0 ? (
                                        <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                                            {entry.setHere}
                                            <span className="sr-only">
                                                {' '}
                                                set here
                                            </span>
                                        </span>
                                    ) : null}
                                </button>
                            </li>
                        )
                    })}
                </ul>
            </nav>
            <div className="lg:hidden">
                <Select
                    aria-label="Settings page"
                    value={current}
                    onValueChange={onSelect}
                    options={entries.map((entry) => ({
                        value: entry.id,
                        label:
                            entry.setHere > 0
                                ? `${entry.label} (${String(entry.setHere)} set here)`
                                : entry.label,
                    }))}
                    className="w-full"
                />
            </div>
        </>
    )
}
