'use client'

import { ChevronLeft, ChevronRight } from 'lucide-react'

import { Button } from '../input/button'
import { Select } from '../input/select'

import { pageRange, rangeLabel } from './pagination-model/pagination-model'

/**
 * Offset/limit pagination: "21–40 of 133", Previous, Next, and an optional rows-per-page picker.
 * Controlled from outside (usually the URL): it only reports the new offset or limit.
 * Changing the limit also moves to the first page (pass `onLimitChange` and reset offset there).
 *
 * `total` may be omitted when the API does not return one; then pass `count` (rows on this page).
 *
 * ```tsx
 * <Pagination offset={state.offset} limit={state.limit} total={data.total}
 *   onOffsetChange={(offset) => set({ offset })}
 *   onLimitChange={(limit) => set({ limit, offset: 0 })} />
 * ```
 */
export function Pagination({
    offset,
    limit,
    total,
    count,
    onOffsetChange,
    onLimitChange,
    limits = [20, 50, 100],
    disabled = false,
}: {
    offset: number
    limit: number
    total?: number | undefined
    count?: number | undefined
    onOffsetChange: (offset: number) => void
    onLimitChange?: (limit: number) => void
    limits?: readonly number[]
    /** While a page is loading. */
    disabled?: boolean
}) {
    const range = pageRange({ offset, limit, total, count })
    // NOTHING TO PAGINATE. The table above already explains why it is empty; under an
    // empty state this bar added "No results", a rows-per-page picker and two disabled
    // buttons — three pieces of furniture for zero rows.
    if (range.total === 0 || (range.total === undefined && count === 0))
        return null
    return (
        <nav
            aria-label="Pagination"
            className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3"
        >
            <p aria-live="polite" className="text-muted-foreground">
                {rangeLabel(range)}
            </p>
            <div className="flex flex-wrap items-center gap-2">
                {onLimitChange ? (
                    <Select
                        aria-label="Rows per page"
                        value={String(limit)}
                        onValueChange={(next) => {
                            onLimitChange(Number(next))
                        }}
                        options={limits.map((size) => ({
                            value: String(size),
                            label: `${String(size)} per page`,
                        }))}
                        className="h-8 w-auto"
                    />
                ) : null}
                <Button
                    size="sm"
                    iconStart={
                        <ChevronLeft aria-hidden className="rtl:rotate-180" />
                    }
                    disabled={disabled || !range.hasPrev}
                    onClick={() => {
                        onOffsetChange(range.prevOffset)
                    }}
                >
                    Previous
                </Button>
                <Button
                    size="sm"
                    disabled={disabled || !range.hasNext}
                    onClick={() => {
                        onOffsetChange(range.nextOffset)
                    }}
                >
                    Next
                    <ChevronRight aria-hidden className="rtl:rotate-180" />
                </Button>
            </div>
        </nav>
    )
}
