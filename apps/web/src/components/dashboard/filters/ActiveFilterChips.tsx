'use client'

import { X } from 'lucide-react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import type { ActiveFilter, ListFilterKey } from '@/lib/query'
import { cn } from '@/lib/utils'

export interface ActiveFilterChipsProps {
    filters: readonly ActiveFilter[]
    onRemove: (key: ListFilterKey) => void
    /** Clears filters only. Never resets `sort`. */
    onClear: () => void
    className?: string
}

/**
 * One removable chip per active filter plus `Clear all`
 * (`wave-4/22-filters-search.md §3.5`). Renders nothing when unfiltered.
 */
export function ActiveFilterChips({
    filters,
    onRemove,
    onClear,
    className,
}: ActiveFilterChipsProps) {
    if (filters.length === 0) return null

    return (
        <div
            role="group"
            className={cn('flex flex-wrap items-center gap-1.5', className)}
            aria-label="Active filters"
        >
            {filters.map((filter) => (
                <span
                    key={filter.key}
                    className="border-border/70 bg-muted/60 text-small inline-flex h-7 items-center gap-1.5 rounded-full border pr-1 pl-2.5"
                >
                    <span className="text-muted-foreground">
                        {filter.label}
                    </span>
                    <span className="max-w-40 truncate font-medium">
                        {filter.value}
                    </span>
                    <button
                        type="button"
                        aria-label={`Remove filter ${filter.label}: ${filter.value}`}
                        onClick={() => {
                            onRemove(filter.key)
                        }}
                        className="hover:bg-muted-foreground/15 focus-visible:ring-ring/60 rounded-full p-0.5 outline-none focus-visible:ring-2"
                    >
                        <X className="size-3" aria-hidden />
                    </button>
                </span>
            ))}
            <Button variant="ghost" size="sm" onClick={onClear}>
                Clear all
            </Button>
        </div>
    )
}
