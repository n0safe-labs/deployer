'use client'

import { cn } from '../lib/cn'

/**
 * A quiet busy indicator. With a `label` it is announced (`role="status"`); without one it is
 * decoration and hidden from assistive tech (use that inside a button that already says what it
 * is doing). Under `prefers-reduced-motion` the global rule stops the rotation and the arc stays
 * as a static mark.
 */
export function Spinner({
    size = 16,
    label,
    className,
}: {
    size?: number
    label?: string
    className?: string
}) {
    return (
        <span
            role={label ? 'status' : undefined}
            aria-hidden={label ? undefined : true}
            className={cn('inline-flex shrink-0', className)}
        >
            <svg
                viewBox="0 0 24 24"
                width={size}
                height={size}
                fill="none"
                stroke="currentColor"
                strokeWidth={3}
                strokeLinecap="round"
                className="animate-spin"
                aria-hidden
            >
                <circle cx="12" cy="12" r="9" className="opacity-25" />
                <path d="M21 12a9 9 0 0 0-9-9" />
            </svg>
            {label ? <span className="sr-only">{label}</span> : null}
        </span>
    )
}
