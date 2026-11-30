import { cn } from '@/lib/utils'

import type { ReactNode } from 'react'

/**
 * Band — one hairline row group of the engine landing. A band is a heading, a
 * one-line meta rail and its facts; there is no card inside a card, and the
 * heading is `h2` because the page owns the single `h1`.
 */
export function Band({
    title,
    meta,
    action,
    children,
    className,
}: {
    title: string
    meta?: ReactNode
    action?: ReactNode
    children: ReactNode
    className?: string
}) {
    return (
        <section className={cn('border-border/60 border-t pt-4', className)}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h2 className="text-muted-foreground text-xs font-medium tracking-[0.18em] uppercase">
                    {title}
                </h2>
                <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                    {meta}
                    {action}
                </div>
            </div>
            <div className="mt-2.5">{children}</div>
        </section>
    )
}

/** One label/value pair inside a band's fact grid. */
export function Fact({
    label,
    children,
}: {
    label: string
    children: ReactNode
}) {
    return (
        <div className="min-w-0">
            <dt className="text-muted-foreground text-xs">{label}</dt>
            <dd className="mt-0.5 truncate text-sm">{children}</dd>
        </div>
    )
}
