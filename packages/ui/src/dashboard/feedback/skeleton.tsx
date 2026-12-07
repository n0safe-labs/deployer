import { cn } from '../lib/cn'

import type { ComponentProps } from 'react'

/**
 * A placeholder bar. Skeletons should have the SHAPE of what is loading (same row height, same
 * column count) so nothing jumps when data lands; they are decoration, hidden from assistive tech
 * (the container carries `aria-busy`).
 */
export function Skeleton({ className, ...props }: ComponentProps<'div'>) {
    return (
        <div
            aria-hidden
            className={cn('bg-muted h-4 animate-pulse rounded-md', className)}
            {...props}
        />
    )
}

/** Rows of a list or panel: a title bar and a short trailing bar, like a typical row. */
export function SkeletonRows({
    rows = 4,
    className,
}: {
    rows?: number
    className?: string
}) {
    return (
        <div
            aria-busy="true"
            className={cn('divide-border divide-y', className)}
        >
            {Array.from({ length: rows }, (_, i) => (
                <div key={i} className="flex items-center gap-4 px-4 py-3.5">
                    <Skeleton className="w-40" />
                    <Skeleton className="ml-auto w-20" />
                </div>
            ))}
        </div>
    )
}

/** A bordered card with a heading bar and a few text lines: for a detail panel still loading. */
export function SkeletonCard({
    lines = 3,
    className,
}: {
    lines?: number
    className?: string
}) {
    return (
        <div
            aria-busy="true"
            className={cn(
                'border-border bg-card space-y-3 rounded-lg border p-4',
                className
            )}
        >
            <Skeleton className="h-5 w-1/3" />
            {Array.from({ length: lines }, (_, i) => (
                <Skeleton
                    key={i}
                    className={i === lines - 1 ? 'w-2/3' : 'w-full'}
                />
            ))}
        </div>
    )
}
