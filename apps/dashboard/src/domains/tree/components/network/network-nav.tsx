'use client'

import { cn, Select } from '@deployer/ui/dashboard'

export const NETWORK_PAGES = [
    { id: 'overview', label: 'Overview' },
    { id: 'reach', label: 'Who can talk to whom' },
    { id: 'policies', label: 'Rules' },
    { id: 'routes', label: 'Public routes' },
    { id: 'ports', label: 'Ports' },
    { id: 'bindings', label: 'Bindings' },
] as const

export type NetworkPage = (typeof NETWORK_PAGES)[number]['id']

export const isNetworkPage = (value: string): value is NetworkPage =>
    NETWORK_PAGES.some((entry) => entry.id === value)

/**
 * The pages of the Network tab: a list beside the content on wide screens, a select on phones.
 * `counts` puts a quiet number after a page that holds a list.
 */
export function NetworkNav({
    page,
    onSelect,
    counts = {},
}: {
    page: NetworkPage
    onSelect: (next: NetworkPage) => void
    counts?: Partial<Record<NetworkPage, number>>
}) {
    return (
        <>
            <div className="lg:hidden">
                <Select
                    aria-label="Network page"
                    value={page}
                    options={NETWORK_PAGES.map((entry) => {
                        const count = counts[entry.id]
                        return {
                            value: entry.id,
                            label:
                                count === undefined
                                    ? entry.label
                                    : `${entry.label} (${String(count)})`,
                        }
                    })}
                    onValueChange={(value) => {
                        if (isNetworkPage(value)) onSelect(value)
                    }}
                />
            </div>
            <nav
                aria-label="Network pages"
                className="hidden lg:sticky lg:top-4 lg:block lg:self-start"
            >
                <ul className="space-y-0.5">
                    {NETWORK_PAGES.map((entry) => {
                        const selected = page === entry.id
                        const count = counts[entry.id]
                        return (
                            <li key={entry.id}>
                                <button
                                    type="button"
                                    aria-current={selected ? 'page' : undefined}
                                    onClick={() => {
                                        onSelect(entry.id)
                                    }}
                                    className={cn(
                                        'focus-visible:outline-ring flex min-h-9 w-full items-center justify-between gap-2 rounded-md px-3 py-1.5 text-left text-sm focus-visible:outline-2',
                                        selected
                                            ? 'bg-muted text-foreground font-medium'
                                            : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                                    )}
                                >
                                    <span>{entry.label}</span>
                                    {count === undefined ? null : (
                                        <span className="text-muted-foreground text-xs tabular-nums">
                                            {count}
                                        </span>
                                    )}
                                </button>
                            </li>
                        )
                    })}
                </ul>
            </nav>
        </>
    )
}
