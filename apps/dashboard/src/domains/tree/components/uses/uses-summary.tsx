import { cn } from '@deployer/ui/dashboard'

import { summaryCount, summaryText, type ResolvedUse } from './uses-model'

/**
 * What the group uses, in one line: the provider names, or "Nothing chosen". A filled dot means
 * something is chosen, a hollow one means nothing is; the words say the same.
 */
export function UsesSummary({
    uses,
    max = 3,
    className,
}: {
    uses: readonly ResolvedUse[]
    max?: number
    className?: string
}) {
    const none = summaryCount(uses) === 0
    return (
        <span className={cn('flex min-w-0 items-center gap-1.5', className)}>
            <span
                aria-hidden
                className={cn(
                    'size-2 shrink-0 rounded-full',
                    none ? 'border-muted-foreground border' : 'bg-live'
                )}
            />
            <span className={cn('truncate', none && 'text-muted-foreground')}>
                {summaryText(uses, max)}
            </span>
        </span>
    )
}
