'use client'

import { X } from 'lucide-react'

import { cn } from '@/lib/utils'

import type { ReactNode } from 'react'

/**
 * The one secondary-pane frame (`wave-3/39` P5).
 *
 * Side by side at ≥1280 px, stacked below it — the same rule for a second run
 * and a second log console, so the operator learns one split. The secondary
 * always carries a named frame and one close control; the URL owns whether it
 * exists, so closing it is a navigation, not local state.
 */
export function PaneGrid({
    secondary,
    children,
    className,
}: {
    /** Null → the primary fills the page. */
    secondary: ReactNode | null
    children: ReactNode
    className?: string
}) {
    if (secondary === null) return <>{children}</>
    return (
        <div
            className={cn(
                'grid min-w-0 items-start gap-6 xl:grid-cols-2',
                className
            )}
        >
            <div className="min-w-0">{children}</div>
            <div className="min-w-0">{secondary}</div>
        </div>
    )
}

/** The secondary frame's header: what it is, and the one way out. */
export function PaneHeader({
    title,
    onClose,
}: {
    title: ReactNode
    onClose: () => void
}) {
    return (
        <div className="border-border/60 flex items-center justify-between gap-3 border-b pb-2">
            <h2 className="min-w-0 truncate text-sm font-medium">{title}</h2>
            <button
                type="button"
                onClick={onClose}
                className="text-muted-foreground hover:text-foreground focus-visible:ring-ring inline-flex h-11 shrink-0 items-center gap-1 rounded-md px-2 text-xs focus-visible:ring-2 focus-visible:outline-none md:h-7"
            >
                <X className="size-4" aria-hidden />
                Close pane
            </button>
        </div>
    )
}
