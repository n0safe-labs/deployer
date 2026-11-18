'use client'

import { useEffect, useState, type ReactNode } from 'react'

import { cn } from '@/lib/utils'

import { PageLoading } from './PageStates'

/** How long a read may take before its pending indicator may paint. */
export const DEFERRED_BUSY_MS = 180

/**
 * useDeferredBusy — `true` only once `busy` has lasted `delayMs` (180 by
 * default). A read that settles inside the window paints content with no
 * frame, no skeleton and no fade; past it, the indicator appears once
 * (wave-4/26 §3, D15).
 */
export function useDeferredBusy(busy: boolean, delayMs = DEFERRED_BUSY_MS) {
    const [waited, setWaited] = useState(false)
    const [wasBusy, setWasBusy] = useState(busy)

    if (wasBusy !== busy) {
        setWasBusy(busy)
        if (!busy) setWaited(false)
    }

    useEffect(() => {
        if (!busy) return
        const timer = window.setTimeout(() => {
            setWaited(true)
        }, delayMs)
        return () => {
            window.clearTimeout(timer)
        }
    }, [busy, delayMs])

    return busy && waited
}

/**
 * DeferredLoading — the first-load body of a region.
 *
 * It keeps the reserve mounted but invisible for the first 180 ms, so a fast
 * read swaps in with no skeleton flash and no layout shift, and only a read
 * that outlives the window shows bones. It is for the FIRST load of a surface
 * only: a refetch keeps its rows (use `PendingRegion`), never a skeleton.
 */
export function DeferredLoading({
    busy,
    shape = 'table',
    rows,
    className,
}: {
    busy: boolean
    shape?: 'table' | 'cards' | 'detail' | 'form'
    rows?: number
    className?: string
}) {
    const shown = useDeferredBusy(busy)
    if (!busy) return null
    return (
        <div
            aria-hidden={!shown || undefined}
            className={cn(
                'transition-opacity duration-150',
                shown ? 'opacity-100' : 'opacity-0',
                className
            )}
        >
            <PageLoading shape={shape} rows={rows} />
        </div>
    )
}

/**
 * PendingRegion — dim, never replace.
 *
 * A background refetch, filter change or scope change keeps the rows it is
 * replacing, marks the block `data-pending` and fades it to 0.6 while the new
 * payload lands (wave-4/26 §3, D9). No skeleton, no scroll reset, no spinner.
 */
export function PendingRegion({
    pending,
    className,
    children,
}: {
    pending: boolean
    className?: string
    children: ReactNode
}) {
    return (
        <div
            data-pending={pending ? '' : undefined}
            aria-busy={pending || undefined}
            className={cn(
                'transition-opacity duration-150',
                pending && 'opacity-60',
                className
            )}
        >
            {children}
        </div>
    )
}
