import { cn } from '../lib/cn'

import type { ComponentProps } from 'react'

/** Text for screen readers only. Prefer a visible word; use this to complete an icon. */
export function VisuallyHidden({
    className,
    ...props
}: ComponentProps<'span'>) {
    return <span className={cn('sr-only', className)} {...props} />
}
