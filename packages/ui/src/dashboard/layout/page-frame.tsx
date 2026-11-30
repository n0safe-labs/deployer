import type { ReactNode } from 'react'

import { cn } from '../lib/cn'

const WIDTH = {
    default: '',
    /** Forms and settings: a readable line length. */
    narrow: 'max-w-3xl',
} as const

/**
 * The vertical rhythm of a page: 24px between the header and each block. The app shell already
 * provides the page width, centring and gutters; this adds nothing but spacing (and an optional
 * `narrow` width for form pages).
 *
 * ```tsx
 * <PageFrame>
 *   <PageHeader title="Releases" actions={<Button variant="primary">New release</Button>} />
 *   <Panel title="Rolling out">…</Panel>
 * </PageFrame>
 * ```
 */
export function PageFrame({
    width = 'default',
    className,
    children,
}: {
    width?: keyof typeof WIDTH
    className?: string
    children: ReactNode
}) {
    return (
        <div className={cn('flex flex-col gap-6', WIDTH[width], className)}>
            {children}
        </div>
    )
}

/**
 * The page's one `<h1>`, with an optional description, breadcrumbs above, `meta` under the title
 * (status, an id) and the page's actions on the right (wrapping under the title on a phone).
 * Exactly one primary action per page, and it goes first in `actions`.
 */
export function PageHeader({
    title,
    description,
    actions,
    breadcrumbs,
    meta,
    className,
}: {
    title: ReactNode
    description?: ReactNode
    actions?: ReactNode
    /** A `<Breadcrumbs />`. */
    breadcrumbs?: ReactNode
    meta?: ReactNode
    className?: string
}) {
    return (
        <header className={cn('space-y-3', className)}>
            {breadcrumbs}
            <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
                <div className="min-w-0 space-y-1">
                    <h1 className="font-display text-[28px] leading-8 font-bold break-words">
                        {title}
                    </h1>
                    {meta ? (
                        <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1">
                            {meta}
                        </div>
                    ) : null}
                    {description ? (
                        <p className="text-muted-foreground max-w-prose">
                            {description}
                        </p>
                    ) : null}
                </div>
                {actions ? (
                    <div className="flex flex-wrap items-center gap-2">
                        {actions}
                    </div>
                ) : null}
            </div>
        </header>
    )
}
