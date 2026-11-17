import { cn } from '@/lib/utils'

import type { ReactNode } from 'react'

/**
 * The command center's one surface language.
 *
 * Every block on the page — status band, attention list, activity, fleet,
 * platform figures — is the same hairline panel with an internal rule under its
 * header. That is what makes the page read as one instrument panel instead of a
 * pile of unrelated cards.
 */
export function Panel({
    children,
    className,
}: {
    children: ReactNode
    className?: string
}) {
    return (
        <section
            className={cn(
                'border-border/70 bg-card/40 overflow-hidden rounded-xl border',
                className
            )}
        >
            {children}
        </section>
    )
}

/** A panel's title row: display-face title, a muted qualifier, optional action. */
export function PanelHeader({
    title,
    meta,
    action,
}: {
    title: ReactNode
    meta?: ReactNode
    action?: ReactNode
}) {
    return (
        <div className="border-border/50 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b px-4 py-2.5">
            <div className="flex min-w-0 items-baseline gap-2">
                <h2 className="font-display truncate text-sm font-semibold">
                    {title}
                </h2>
                {meta ? (
                    <span className="text-muted-foreground truncate text-xs">
                        {meta}
                    </span>
                ) : null}
            </div>
            {action}
        </div>
    )
}
