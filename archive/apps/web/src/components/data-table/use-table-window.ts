'use client'

import { useVirtualizer } from '@tanstack/react-virtual'
import {
    useCallback,
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
} from 'react'

/**
 * Row windowing for `DataTableShell` (`wave-3/17`, `wave-4/21 §3`).
 *
 * A list is windowed, not re-read: the shell keeps every row it was given (the
 * server page, or the pages the family-B cursor has loaded) and mounts only the
 * rows inside the scrollport plus `OVERSCAN`. Spacer rows stand in for the rest,
 * so the scrollbar keeps the full height and the table stays one table.
 *
 * The cursor survives because keys stay the full `rows` order — only the DOM
 * shrinks — and `reveal` puts an off-screen row on screen before `↵`/`a` need
 * it.
 */

/** Rows the shell renders in full; below this the DOM is the list. */
export const TABLE_WINDOW_ABOVE = 120

const OVERSCAN = 8
/** Rows painted before the virtualizer has measured the scrollport. */
const FIRST_PAINT_ROWS = 24

const useIsomorphicLayoutEffect =
    typeof window === 'undefined' ? useEffect : useLayoutEffect

export interface TableWindowOptions {
    /** Body rows in `rows` order. */
    count: number
    /** `false` renders every row — small lists pay nothing for the window. */
    enabled: boolean
    /** One row's height in px (`--table-row-height`: 32 compact, 40 default). */
    rowHeight: number
    /** Row identity by index, so the measurement cache follows a row across sorts. */
    rowKey: (index: number) => string
}

export interface TableWindow {
    /** Callback ref for the scrollport (the shell's labelled region). */
    registerScrollport: (node: HTMLDivElement | null) => void
    /** Callback ref for `<tbody>`, measured once to find where rows start. */
    registerBody: (node: HTMLTableSectionElement | null) => void
    /** Indices to render, in order. Every index when not windowed. */
    indices: readonly number[]
    /** Height of the un-rendered rows above the first rendered one. */
    paddingStart: number
    /** Height of the un-rendered rows below the last rendered one. */
    paddingEnd: number
    /** Bring a row into view — the cursor calls this before it moves. */
    reveal: (index: number) => void
    /** `measureElement` for the rendered `<tr>`; `undefined` when not windowed. */
    measureRow: ((node: HTMLTableRowElement | null) => void) | undefined
}

export function useTableWindow({
    count,
    enabled,
    rowHeight,
    rowKey,
}: TableWindowOptions): TableWindow {
    const scrollport = useRef<HTMLDivElement | null>(null)
    const body = useRef<HTMLTableSectionElement | null>(null)
    /** Where the first row sits inside the scrollport: caption + head. */
    const [offset, setOffset] = useState(0)

    const registerScrollport = useCallback((node: HTMLDivElement | null) => {
        scrollport.current = node
    }, [])
    const registerBody = useCallback((node: HTMLTableSectionElement | null) => {
        body.current = node
    }, [])

    useIsomorphicLayoutEffect(() => {
        const region = scrollport.current
        const tbody = body.current
        if (!enabled || region === null || tbody === null) return
        // Measured at any scroll position: the head keeps its flow box while its
        // cells stick, so the differential is stable.
        const measure = () => {
            const next = Math.max(
                0,
                tbody.getBoundingClientRect().top -
                    region.getBoundingClientRect().top +
                    region.scrollTop
            )
            setOffset((current) =>
                Math.abs(current - next) < 1 ? current : next
            )
        }
        measure()
        if (typeof ResizeObserver === 'undefined') return
        const observer = new ResizeObserver(measure)
        observer.observe(region)
        return () => {
            observer.disconnect()
        }
    }, [enabled, count, rowHeight])

    const virtualizer = useVirtualizer<HTMLDivElement, HTMLTableRowElement>({
        count: enabled ? count : 0,
        getScrollElement: () => scrollport.current,
        estimateSize: () => rowHeight,
        overscan: OVERSCAN,
        scrollMargin: offset,
        scrollPaddingStart: offset,
        getItemKey: (index) => rowKey(index),
    })

    const items = enabled ? virtualizer.getVirtualItems() : []
    const indices =
        enabled && items.length > 0
            ? items.map((item) => item.index)
            : enabled
              ? Array.from(
                    { length: Math.min(count, FIRST_PAINT_ROWS) },
                    (_, index) => index
                )
              : Array.from({ length: count }, (_, index) => index)

    const first = items[0]
    const last = items[items.length - 1]
    const paddingStart =
        first === undefined ? 0 : Math.max(0, first.start - offset)
    const paddingEnd =
        last === undefined
            ? 0
            : Math.max(0, virtualizer.getTotalSize() - (last.end - offset))

    const reveal = useCallback(
        (index: number) => {
            if (!enabled || index < 0) return
            virtualizer.scrollToIndex(index, { align: 'auto' })
        },
        [enabled, virtualizer]
    )

    return {
        registerScrollport,
        registerBody,
        indices,
        paddingStart,
        paddingEnd,
        reveal,
        measureRow: enabled ? virtualizer.measureElement : undefined,
    }
}
