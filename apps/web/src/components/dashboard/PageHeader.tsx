import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'

import { cn } from '@/lib/utils'

import { TableSkeleton } from './Skeletons'

import type { ReactNode } from 'react'

/**
 * PageHeader — the single page-title pattern for the dashboard.
 *
 * Consistent anatomy:
 *   eyebrow  → uppercase micro-label (context, e.g. "Docker workspace")
 *   title    → h1, `text-2xl font-semibold tracking-tight`
 *   badge    → inline status chip next to the title (e.g. "v3")
 *   description → muted, max-w-3xl
 *   actions  → right-aligned action cluster (buttons, links)
 *
 * The eyebrow carries structure (what section you're in), the title says
 * what the page is, and actions live at the top-right for scannability.
 */
export function PageHeader({
    eyebrow,
    title,
    badge,
    description,
    actions,
    className,
}: {
    eyebrow?: ReactNode
    title: ReactNode
    badge?: ReactNode
    description?: ReactNode
    actions?: ReactNode
    className?: string
}) {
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
                <div className="flex flex-wrap items-center gap-3">
                    <h1 className="text-2xl font-semibold tracking-tight">
                        {title}
                    </h1>
                    {badge}
                </div>
                {description ? (
                    <p className="text-muted-foreground max-w-3xl text-sm">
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

/**
 * PageFrame — the page's own header, painted while its data streams.
 *
 * ── WHY THIS IS NOT `PageSkeleton` ──────────────────────────────────────────
 * A fallback that draws its own header BONES below `PageHeader` shows two
 * headers: the real one, then a lookalike. And a fallback with no content block
 * leaves the page empty until the data arrives, which is a downward jump.
 *
 * So the frame is: the SAME `PageHeader` the view renders (identical props and
 * margins, no shift), then a toolbar line and one content block shaped like the
 * table, card grid or form that will replace it. A page that is mostly a stats
 * strip passes `strip`; one whose first block is a different height passes
 * `contentClassName`.
 */
export function PageFrame({
    eyebrow,
    title,
    badge,
    description,
    actions,
    shape,
    strip = true,
    className,
    contentClassName,
}: {
    eyebrow?: ReactNode
    title: ReactNode
    badge?: ReactNode
    description?: ReactNode
    actions?: ReactNode
    /** First content block's real shape. Omit for a generic block. */
    shape?: 'table' | 'cards' | 'form'
    /** Reserve the stats/toolbar line between the header and the content. */
    strip?: boolean
    /** Spacing of the view's root, so the frame and the view share it. */
    className?: string
    contentClassName?: string
}) {
    return (
        <div
            role="status"
            aria-busy="true"
            aria-label={`Loading ${typeof title === 'string' ? title : 'page'}`}
            className={cn('space-y-5', className)}
        >
            <PageHeader
                eyebrow={eyebrow}
                title={title}
                badge={badge}
                description={description}
                actions={actions}
            />
            {strip ? (
                <Skeleton className="h-12 w-full rounded-xl" />
            ) : null}
            {shape ? (
                <FrameContent shape={shape} className={contentClassName} />
            ) : (
                <Skeleton
                    className={cn('h-96 w-full rounded-xl', contentClassName)}
                />
            )}
        </div>
    )
}

function FrameContent({
    shape,
    className,
}: {
    shape: 'table' | 'cards' | 'form'
    className?: string
}) {
    if (shape === 'table') {
        return (
            <div
                className={cn(
                    'border-border/60 rounded-xl border p-4',
                    className
                )}
            >
                <TableSkeleton rows={6} columns={4} />
            </div>
        )
    }
    if (shape === 'cards') {
        return (
            <div
                className={cn(
                    'grid gap-4 sm:grid-cols-2 lg:grid-cols-3',
                    className
                )}
            >
                {[0, 1, 2].map((i) => (
                    <div
                        key={i}
                        className="border-border/60 space-y-3 rounded-xl border p-4"
                    >
                        <Skeleton className="h-4 w-24" />
                        <Skeleton className="h-8 w-16" />
                        <Skeleton className="h-3 w-full" />
                    </div>
                ))}
            </div>
        )
    }
    return (
        <div
            className={cn(
                'border-border/60 space-y-5 rounded-xl border p-4',
                className
            )}
        >
            {[0, 1, 2].map((i) => (
                <div key={i} className="space-y-2">
                    <Skeleton className="h-4 w-32" />
                    <Skeleton className="h-10 w-full" />
                </div>
            ))}
        </div>
    )
}
