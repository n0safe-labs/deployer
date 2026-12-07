'use client'

import { useId, type ReactNode } from 'react'

import { cn } from '../lib/cn'

/**
 * A bordered surface with an optional titled header. One radius, a rule, no shadow: the structure
 * carries the hierarchy, not decoration. Lists and tables go in edge to edge (the default);
 * `padded` adds 16px padding for prose, forms and key/value lists.
 *
 * ```tsx
 * <Panel title="Rolling out" meta="2 now" actions={<Button size="sm">Refresh</Button>}>…</Panel>
 * ```
 */
export function Panel({
    title,
    meta,
    description,
    actions,
    footer,
    padded = false,
    as: Heading = 'h2',
    className,
    children,
}: {
    title?: ReactNode
    /** A count or a qualifier beside the title, e.g. "3 of 41". */
    meta?: ReactNode
    /** One quiet line under the title. */
    description?: ReactNode
    actions?: ReactNode
    footer?: ReactNode
    padded?: boolean
    /** Heading level; the page `<h1>` is `PageHeader`'s, panels are `h2` unless nested. */
    as?: 'h2' | 'h3'
    className?: string
    children: ReactNode
}) {
    const headingId = useId()
    return (
        <section
            aria-labelledby={title ? headingId : undefined}
            className={cn(
                'bg-card border-border overflow-hidden rounded-lg border',
                className
            )}
        >
            {title ? (
                <header className="border-border flex min-h-12 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b px-4 py-2">
                    <div className="min-w-0">
                        <div className="flex items-baseline gap-2.5">
                            <Heading
                                id={headingId}
                                className="font-display text-xl leading-[26px] font-semibold"
                            >
                                {title}
                            </Heading>
                            {meta ? (
                                <span className="text-muted-foreground">
                                    {meta}
                                </span>
                            ) : null}
                        </div>
                        {description ? (
                            <p className="text-muted-foreground">
                                {description}
                            </p>
                        ) : null}
                    </div>
                    {actions ? (
                        <div className="flex items-center gap-2">{actions}</div>
                    ) : null}
                </header>
            ) : null}
            <div className={padded ? 'p-4' : undefined}>{children}</div>
            {footer ? (
                <footer className="border-border border-t px-4 py-3">
                    {footer}
                </footer>
            ) : null}
        </section>
    )
}

/**
 * A titled block WITHOUT a surface: for grouping on a page or inside a padded panel, where a
 * second border would be noise ("Danger zone", "Environment variables").
 */
export function Section({
    title,
    description,
    actions,
    as: Heading = 'h2',
    className,
    children,
}: {
    title: ReactNode
    description?: ReactNode
    actions?: ReactNode
    as?: 'h2' | 'h3'
    className?: string
    children: ReactNode
}) {
    const headingId = useId()
    return (
        <section
            aria-labelledby={headingId}
            className={cn('space-y-3', className)}
        >
            <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2">
                <div className="min-w-0">
                    <Heading
                        id={headingId}
                        className="font-display text-xl leading-[26px] font-semibold"
                    >
                        {title}
                    </Heading>
                    {description ? (
                        <p className="text-muted-foreground max-w-prose">
                            {description}
                        </p>
                    ) : null}
                </div>
                {actions ? (
                    <div className="flex items-center gap-2">{actions}</div>
                ) : null}
            </div>
            {children}
        </section>
    )
}
