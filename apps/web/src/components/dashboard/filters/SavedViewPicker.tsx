'use client'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { findView, type ViewRegistry } from '@/lib/query'

export interface SavedViewPickerProps {
    registry: ViewRegistry
    /** The `?view=` slug, or `''` when none. */
    value: string
    onChange: (slug: string) => void
}

/**
 * Saved-view picker plus the pinned chips (`wave-4/22 §3.5` item 4).
 *
 * It reads `?view=` and nothing else: no effect, no storage, no write on
 * mount. The URL the operator pasted is the URL everybody sees (AUDIT F2).
 * Resolution of the slug into params is the page's read-only job, so it does
 * not rewrite the address bar either.
 */
export function SavedViewPicker({
    registry,
    value,
    onChange,
}: SavedViewPickerProps) {
    const resolved = value === '' ? undefined : findView(registry, value)
    const pinned = registry.pinned
        .map((slug) => findView(registry, slug))
        .filter((view) => view !== undefined)

    return (
        <div className="flex flex-wrap items-center gap-1.5">
            <label className="sr-only" htmlFor="saved-view">
                Saved view
            </label>
            <select
                id="saved-view"
                aria-label="Saved view"
                className="border-border/70 bg-background/70 h-8 rounded-md border px-2 text-[0.8125rem]"
                value={resolved ? value : ''}
                onChange={(event) => {
                    onChange(event.target.value)
                }}
            >
                <option value="">
                    {value !== '' && !resolved
                        ? `View “${value}” not found`
                        : 'No saved view'}
                </option>
                {registry.list.map((view) => (
                    <option key={view.slug} value={view.slug}>
                        {view.label}
                    </option>
                ))}
            </select>
            {pinned.map((view) => (
                <Button
                    key={view.slug}
                    variant={view.slug === value ? 'secondary' : 'ghost'}
                    size="sm"
                    aria-pressed={view.slug === value}
                    onClick={() => {
                        onChange(view.slug === value ? '' : view.slug)
                    }}
                >
                    {view.label}
                </Button>
            ))}
        </div>
    )
}
