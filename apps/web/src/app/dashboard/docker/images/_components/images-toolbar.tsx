'use client'

import { RefreshCw, Search } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'

import { SEARCH_DEBOUNCE_MS } from '@/components/dashboard/filters/FilterBar'
import { cn } from '@/lib/utils'

import type { ImageView } from '../models'

const VIEWS: readonly { value: ImageView; label: string }[] = [
    { value: 'all', label: 'All' },
    { value: 'dangling', label: 'Dangling' },
]

/**
 * Images toolbar: one search, one segmented view, one refresh.
 *
 * Search writes `q` after the shared 300 ms pause (the same constant
 * `FilterBar` uses) and the view writes with `push` through `useListQuery`.
 * There is no `In use` segment: the list contract carries no container
 * reference, so that filter could only be a client-side window.
 */
export function ImagesToolbar({
    q,
    view,
    onSearch,
    onViewChange,
    onRefresh,
    isFetching,
}: {
    q: string
    view: ImageView
    onSearch: (q: string) => void
    onViewChange: (view: ImageView) => void
    onRefresh: () => void
    isFetching: boolean
}) {
    // A draft keeps the caret responsive; it is dropped the moment the URL's
    // `q` moves to another value (back/forward, reset).
    const [draft, setDraft] = useState<{ base: string; text: string } | null>(
        null
    )
    const text = draft !== null && draft.base === q ? draft.text : q

    const latestSearch = useRef(onSearch)
    useEffect(() => {
        latestSearch.current = onSearch
    })

    useEffect(() => {
        if (text === q) return
        const timer = setTimeout(() => {
            latestSearch.current(text)
        }, SEARCH_DEBOUNCE_MS)
        return () => {
            clearTimeout(timer)
        }
    }, [text, q])

    return (
        <div
            role="group"
            aria-label="Image filters"
            className="flex flex-wrap items-center gap-2"
        >
            <div className="relative">
                <Search
                    className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
                    aria-hidden
                />
                <Input
                    type="search"
                    aria-label="Search images by repository"
                    placeholder="Search repository"
                    value={text}
                    onChange={(event) => {
                        setDraft({ base: q, text: event.target.value })
                    }}
                    className="h-8 w-56 pl-8"
                />
            </div>

            <div
                role="group"
                aria-label="Image view"
                className="border-border/70 flex items-center gap-0.5 rounded-md border p-0.5"
            >
                {VIEWS.map((option) => (
                    <Button
                        key={option.value}
                        type="button"
                        size="sm"
                        variant={view === option.value ? 'secondary' : 'ghost'}
                        aria-pressed={view === option.value}
                        className="h-6 px-2 text-xs"
                        onClick={() => {
                            onViewChange(option.value)
                        }}
                    >
                        {option.label}
                    </Button>
                ))}
            </div>

            <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={onRefresh}
                disabled={isFetching}
            >
                <RefreshCw
                    className={cn(
                        'size-3.5',
                        isFetching && 'animate-spin motion-reduce:animate-none'
                    )}
                    aria-hidden
                />
                Refresh
            </Button>
        </div>
    )
}
