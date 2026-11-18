'use client'

import { Search } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { Input } from '@n0safe-labs/ui/components/shadcn/input'

import type {
    ActiveFilter,
    ListFilterKey,
    ListQuery,
    ViewRegistry,
} from '@/lib/query'
import { cn } from '@/lib/utils'

import { ActiveFilterChips } from './ActiveFilterChips'
import { SavedViewPicker } from './SavedViewPicker'

/** The search field writes to the URL once typing pauses. */
export const SEARCH_DEBOUNCE_MS = 300

/** Facets a page fills from the server's facet list, never from loaded rows. */
export type FacetKey = Exclude<ListFilterKey, 'q' | 'from' | 'to' | 'view'>

export interface FilterFacet {
    key: FacetKey
    label: string
    options: readonly { value: string; label: string }[]
}

export interface FilterBarProps {
    /** The `useListQuery` result; the bar reads and writes only through it. */
    query: {
        params: ListQuery
        /** Method syntax: a list whose schema narrows a facet still fits. */
        set(patch: Partial<ListQuery>): void
        clearFilters(): void
        activeFilters: readonly ActiveFilter[]
    }
    /** Names the fields searched, e.g. `Search service, image, container`. */
    searchPlaceholder: string
    facets?: readonly FilterFacet[]
    /** One control for `sort`: values are already `<key>` or `<key>.desc`. */
    sortOptions?: readonly { value: string; label: string }[]
    views?: ViewRegistry
    /** Defaults to writing `?view=<slug>`; the page resolves the params read-only. */
    onViewChange?: (slug: string) => void
    className?: string
}

/**
 * The list filter bar (`wave-4/22-filters-search.md §3.5`), in the settled
 * order: search, facets, sort, saved views, then one removable chip per
 * active filter and `Clear all`.
 *
 * Every write goes through `useListQuery`, so filters replace history and a
 * page or view change pushes it.
 */
export function FilterBar({
    query,
    searchPlaceholder,
    facets = [],
    sortOptions = [],
    views,
    onViewChange,
    className,
}: FilterBarProps) {
    const { params, activeFilters } = query

    // A draft keeps the caret responsive; it is dropped the moment the URL's
    // `q` moves to another value (back/forward, chip removal, reset), so the
    // address bar stays the only owner of the value.
    const [draft, setDraft] = useState<{ base: string; text: string } | null>(
        null
    )
    const text =
        draft !== null && draft.base === params.q ? draft.text : params.q

    // Through a ref so a live list re-render cannot restart the 300 ms timer.
    const latest = useRef(query)
    useEffect(() => {
        latest.current = query
    })

    useEffect(() => {
        if (text === params.q) return
        const timer = setTimeout(() => {
            latest.current.set({ q: text })
        }, SEARCH_DEBOUNCE_MS)
        return () => {
            clearTimeout(timer)
        }
    }, [text, params.q])

    const setView =
        onViewChange ??
        ((slug: string) => {
            query.set({ view: slug })
        })

    return (
        <div
            role="group"
            aria-label="Filters"
            className={cn('flex flex-wrap items-center gap-2', className)}
        >
            <div className="relative">
                <Search
                    className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
                    aria-hidden
                />
                <Input
                    type="search"
                    aria-label={searchPlaceholder}
                    placeholder={searchPlaceholder}
                    value={text}
                    onChange={(event) => {
                        setDraft({ base: params.q, text: event.target.value })
                    }}
                    className="h-8 w-56 pl-8"
                />
            </div>
            {facets.map((facet) => (
                <select
                    key={facet.key}
                    aria-label={facet.label}
                    className="border-border/70 bg-background/70 h-8 rounded-md border px-2 text-[0.8125rem]"
                    value={params[facet.key]}
                    onChange={(event) => {
                        const patch: Partial<Record<FacetKey, string>> = {
                            [facet.key]: event.target.value,
                        }
                        query.set(patch)
                    }}
                >
                    {facet.options.map((option) => (
                        <option key={option.value} value={option.value}>
                            {option.label}
                        </option>
                    ))}
                </select>
            ))}
            {sortOptions.length > 0 && (
                <select
                    aria-label="Sort"
                    className="border-border/70 bg-background/70 h-8 rounded-md border px-2 text-[0.8125rem]"
                    value={params.sort}
                    onChange={(event) => {
                        query.set({ sort: event.target.value })
                    }}
                >
                    {sortOptions.map((option) => (
                        <option key={option.value} value={option.value}>
                            {option.label}
                        </option>
                    ))}
                </select>
            )}
            {views && (
                <SavedViewPicker
                    registry={views}
                    value={params.view}
                    onChange={setView}
                />
            )}
            <ActiveFilterChips
                filters={activeFilters}
                onClear={() => {
                    query.clearFilters()
                }}
                onRemove={(key) => {
                    const patch: Partial<Record<ListFilterKey, string>> = {
                        [key]: '',
                    }
                    query.set(patch)
                }}
            />{' '}
        </div>
    )
}
