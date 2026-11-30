import { cn } from '@/lib/utils'

import type { ReactNode } from 'react'

/**
 * PageBody — the one owner of content measure and vertical rhythm.
 *
 * The shell only pads; a page's job picks the width (wave-3/02 §2) and the body
 * owns every gap below the header. A view never sets a root `max-w-*` or
 * `space-y-*` again: it passes sections as children, and the template decides
 * what "one section apart" means at each breakpoint.
 */
export type PageWidth = 'prose' | 'form' | 'standard' | 'wide'

/** 640 / 880 / 1200 / 1536. */
export const PAGE_WIDTHS: Record<PageWidth, string> = {
    prose: 'max-w-[40rem]',
    form: 'max-w-[55rem]',
    standard: 'max-w-[75rem]',
    wide: 'max-w-[96rem]',
}

export function PageBody({
    width = 'standard',
    className,
    children,
}: {
    width?: PageWidth
    className?: string
    children?: ReactNode
}) {
    return (
        <div
            className={cn(
                'mx-auto w-full space-y-4 md:space-y-6',
                PAGE_WIDTHS[width],
                className
            )}
        >
            {children}
        </div>
    )
}
