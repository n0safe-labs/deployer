import { cn } from '@/lib/utils'

import type { ReactNode } from 'react'

/**
 * PageHeader — the single page-title pattern for the dashboard.
 *
 * Consistent anatomy:
 *   eyebrow  → uppercase micro-label (kind: "Project", "Settings", …)
 *   title    → h1, `text-2xl font-semibold tracking-tight` (one per route)
 *   chips    → at most two status chips beside the title
 *   context  → one muted line, readable measure
 *   actions  → right-aligned cluster; below `lg` it wraps under the title
 *
 * Breadcrumbs and back affordances belong to the shell, never to a page.
 */
export function PageHeader({
    eyebrow,
    title,
    badge,
    chips,
    description,
    actions,
    className,
}: {
    eyebrow?: ReactNode
    title: ReactNode
    /** @deprecated Pass `chips`; kept so existing callers compile. */
    badge?: ReactNode
    /** Status chips beside the title. Extra entries past two are dropped. */
    chips?: readonly ReactNode[]
    description?: ReactNode
    actions?: ReactNode
    className?: string
}) {
    const tags = [badge, ...(chips ?? [])]
        .filter((chip) => chip !== null && chip !== undefined && chip !== false)
        .slice(0, 2)

    return (
        <div
            className={cn(
                'flex flex-wrap items-start justify-between gap-x-4 gap-y-3',
                className
            )}
        >
            <div className="min-w-0 space-y-1.5">
                {eyebrow ? (
                    <p className="text-muted-foreground text-xs font-medium tracking-[0.18em] uppercase">
                        {eyebrow}
                    </p>
                ) : null}
                <div className="flex flex-wrap items-center gap-2">
                    <h1
                        tabIndex={-1}
                        className="scroll-mt-24 text-2xl font-semibold tracking-tight focus:outline-none"
                    >
                        {title}
                    </h1>
                    {tags.map((chip, i) => (
                        <span key={i} className="inline-flex">
                            {chip}
                        </span>
                    ))}
                </div>
                {description ? (
                    <p className="text-muted-foreground max-w-[72ch] text-sm">
                        {description}
                    </p>
                ) : null}
            </div>
            {actions ? (
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {actions}
                </div>
            ) : null}
        </div>
    )
}

// Barrel compatibility: `index.ts` still re-exports `PageFrame` from this file.
export { PageFrame, PAGE_TEMPLATE_WIDTH, type PageTemplate } from './PageFrame'
export { PageBody, PAGE_WIDTHS, type PageWidth } from './PageBody'
export { contentShape, ContentReserve, type ContentShape } from './Skeletons'
