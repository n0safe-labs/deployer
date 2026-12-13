'use client'

import { useEffect, useState, type ReactNode } from 'react'

import { Time } from '../data/time/time'
import { Button } from '../input/button'
import { cn } from '../lib/cn'

import {
    DEFERRED_BUSY_MS,
    shouldPaintDeferred,
    staleSinceLabel,
    type StaleMoment,
} from './deferred-model/deferred-model'
import { Skeleton, SkeletonCard, SkeletonRows } from './skeleton'

export type DeferredShape = 'table' | 'cards' | 'detail' | 'form'

/**
 * `true` only once `busy` has lasted `delayMs` (180 by default). A read that
 * settles inside the window paints content with no frame, no skeleton and no
 * fade; past it, the indicator appears once. The timer is cleared on unmount
 * and on the flip back to idle, so a later read gets a fresh window.
 */
export function useDeferredBusy(
    busy: boolean,
    delayMs = DEFERRED_BUSY_MS
): boolean {
    const [waited, setWaited] = useState(false)

    useEffect(() => {
        if (!busy) {
            // eslint-disable-next-line react-hooks/set-state-in-effect -- a later read starts a fresh window
            setWaited(false)
            return
        }
        const timer = window.setTimeout(() => {
            setWaited(true)
        }, delayMs)
        return () => {
            window.clearTimeout(timer)
        }
    }, [busy, delayMs])

    return shouldPaintDeferred(busy, waited)
}

/** The bones for a first load, shaped like the region they stand in for. */
function DeferredBones({
    shape,
    rows,
}: {
    shape: DeferredShape
    rows?: number
}) {
    if (shape === 'cards') {
        return (
            <div className="grid gap-3 sm:grid-cols-2">
                {Array.from({ length: rows ?? 4 }, (_, index) => (
                    <SkeletonCard key={index} />
                ))}
            </div>
        )
    }
    if (shape === 'detail') {
        return (
            <div className="space-y-3">
                <SkeletonCard lines={4} />
                <div className="border-border bg-card overflow-hidden rounded-lg border">
                    <SkeletonRows rows={rows ?? 4} />
                </div>
            </div>
        )
    }
    if (shape === 'form') {
        return (
            <div className="border-border bg-card space-y-5 rounded-lg border p-4">
                <Skeleton className="h-5 w-1/4" />
                {Array.from({ length: rows ?? 3 }, (_, index) => (
                    <div key={index} className="space-y-2">
                        <Skeleton className="w-32" />
                        <Skeleton className="h-9 w-full" />
                    </div>
                ))}
            </div>
        )
    }
    return (
        <div className="border-border bg-card overflow-hidden rounded-lg border">
            <div className="border-border flex items-center gap-3 border-b px-4 py-3">
                <Skeleton className="h-9 w-56 max-w-full" />
                <Skeleton className="ml-auto h-9 w-24" />
            </div>
            <SkeletonRows rows={rows ?? 6} />
        </div>
    )
}

/**
 * The first-load body of a region.
 *
 * It keeps the reserve mounted but invisible for the first 180 ms, so a fast
 * read swaps in with no skeleton flash and no layout shift, and only a read
 * that outlives the window shows bones. It is for the FIRST load of a surface
 * only: a refetch keeps its rows (`PendingRegion`), never a skeleton.
 *
 * Pass the real region as `children`; without it the bones follow `shape`.
 */
export function DeferredLoading({
    busy,
    children,
    shape = 'table',
    rows,
    className,
}: {
    busy: boolean
    children?: ReactNode
    shape?: DeferredShape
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
            {children ?? <DeferredBones shape={shape} rows={rows} />}
        </div>
    )
}

/**
 * Dim, never replace.
 *
 * A background refetch, filter change or scope change keeps the rows it is
 * replacing, marks the block `data-pending` and fades it to 0.6 while the new
 * payload lands. No skeleton, no scroll reset, no spinner.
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

/**
 * Rows on screen whose last refresh failed. A table that keeps stale rows must
 * say so instead of reading as current data; it renders nothing when there is
 * no moment to name.
 */
export function StaleMarker({
    since,
    onRetry,
    label,
    className,
}: {
    /** When the last good read landed, usually `query.errorUpdatedAt`. */
    since: StaleMoment
    onRetry?: () => void
    /** Replaces "Not updating since"; the time still follows from `since`. */
    label?: string
    className?: string
}) {
    const summary = label ?? staleSinceLabel(since)
    if (summary === null) return null
    return (
        <div
            className={cn(
                'text-muted-foreground flex flex-wrap items-center gap-2 text-sm',
                className
            )}
        >
            <span className="inline-flex flex-wrap items-baseline gap-1.5">
                <span>{summary}</span>
                <span aria-hidden className="text-muted-foreground/50">
                    ·
                </span>
                <Time value={since} className="text-xs" />
            </span>
            {onRetry ? (
                <Button variant="quiet" size="sm" onClick={onRetry}>
                    Try again
                </Button>
            ) : null}
        </div>
    )
}
