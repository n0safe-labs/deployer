import { cn } from '../lib/cn'
import { formatNumber } from '../lib/format/format'

import type { ComponentProps } from 'react'

/** A neutral label for a category or attribute ("Preview", "Default"). Not a status: use `StatusMark`. */
export function Badge({ className, ...props }: ComponentProps<'span'>) {
    return (
        <span
            className={cn(
                'border-border text-muted-foreground inline-flex h-6 items-center rounded-lg border px-2 text-sm whitespace-nowrap',
                className
            )}
            {...props}
        />
    )
}

/** A neutral number beside a title or tab. A `count` of `undefined` renders nothing (not 0). */
export function CountBadge({
    count,
    className,
}: {
    count: number | undefined
    className?: string
}) {
    if (count === undefined) return null
    return (
        <span
            className={cn(
                'bg-muted text-muted-foreground inline-flex h-5 min-w-5 items-center justify-center rounded-md px-1.5 text-xs font-medium',
                className
            )}
        >
            {formatNumber(count)}
        </span>
    )
}
